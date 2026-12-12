from __future__ import annotations

import calendar
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import ROLE_EMPLOYEE, ROLE_HR, Attendance, LocationPing, User, utcnow
from ..schemas import LocationIn
from ..security import get_active_user, limiter, require_hr
from ..services.rules import (
    DAY_CREDIT,
    attendance_status,
    distance_m,
    get_org,
    local_now,
    office_status,
    office_window,
    serialize_attendance,
    to_local,
    working_days_in_month,
)
from .common import parse_month

router = APIRouter(prefix="/api/attendance", tags=["attendance"])


def _employee_only(user: User) -> None:
    if user.role != ROLE_EMPLOYEE:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only employees mark attendance.")


def _today_record(db: Session, user_id: int, day: date) -> Attendance | None:
    return db.scalar(select(Attendance).where(Attendance.user_id == user_id, Attendance.work_date == day))


def _check_geofence(org, dist: float | None) -> None:  # noqa: ANN001
    if org.enforce_geofence and org.geofence_radius_m and dist is not None and dist > org.geofence_radius_m:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            f"You appear to be {int(dist)} m from the office. Attendance can only be marked within "
            f"{org.geofence_radius_m} m.",
        )


@router.post("/check-in", status_code=201)
def check_in(loc: LocationIn, user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    _employee_only(user)
    limiter.check(f"checkin:{user.id}", 10, 60)
    org = get_org(db)
    now = local_now(org)
    st = office_status(org, now)
    if not st["is_working_day"]:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Today is not a working day.")
    if not st["checkin_open"]:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Check-in is only open during office hours.")
    if _today_record(db, user.id, now.date()):
        raise HTTPException(status.HTTP_409_CONFLICT, "You have already checked in today.")
    dist = distance_m(org, loc.lat, loc.lng)
    _check_geofence(org, dist)
    start, _ = office_window(org, now.date())
    rec = Attendance(
        user_id=user.id, work_date=now.date(), check_in_at=utcnow(),
        is_late=now > start + timedelta(minutes=org.grace_minutes),
        in_lat=loc.lat, in_lng=loc.lng, in_accuracy_m=loc.accuracy, in_distance_m=dist,
    )
    db.add(rec)
    db.flush()
    db.add(LocationPing(user_id=user.id, attendance_id=rec.id, lat=loc.lat, lng=loc.lng,
                        accuracy_m=loc.accuracy, distance_m=dist))
    db.commit()
    return {"record": serialize_attendance(org, rec, now.date())}


@router.post("/check-out")
def check_out(loc: LocationIn, user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    _employee_only(user)
    limiter.check(f"checkout:{user.id}", 10, 60)
    org = get_org(db)
    now = local_now(org)
    rec = _today_record(db, user.id, now.date())
    if not rec:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "You have not checked in today.")
    if rec.check_out_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "You have already checked out today.")
    dist = distance_m(org, loc.lat, loc.lng)
    rec.check_out_at = utcnow()
    rec.out_lat, rec.out_lng, rec.out_accuracy_m, rec.out_distance_m = loc.lat, loc.lng, loc.accuracy, dist
    db.add(LocationPing(user_id=user.id, attendance_id=rec.id, lat=loc.lat, lng=loc.lng,
                        accuracy_m=loc.accuracy, distance_m=dist))
    db.commit()
    return {"record": serialize_attendance(org, rec, now.date())}


@router.post("/ping", status_code=202)
def ping(loc: LocationIn, user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    """Location sample while checked in. Accepted only during office hours."""
    _employee_only(user)
    org = get_org(db)
    now = local_now(org)
    if not office_status(org, now)["in_office_hours"]:
        return {"accepted": False, "reason": "outside_office_hours"}
    rec = _today_record(db, user.id, now.date())
    if not rec or rec.check_out_at:
        return {"accepted": False, "reason": "not_checked_in"}
    limiter.check(f"ping:{user.id}", 1, 120)
    db.add(LocationPing(user_id=user.id, attendance_id=rec.id, lat=loc.lat, lng=loc.lng,
                        accuracy_m=loc.accuracy, distance_m=distance_m(org, loc.lat, loc.lng)))
    db.commit()
    return {"accepted": True}


def _month_view(db: Session, org, user: User, year: int, month: int) -> dict:  # noqa: ANN001
    start = date(year, month, 1)
    end = date(year, month, calendar.monthrange(year, month)[1])
    recs = db.scalars(
        select(Attendance).where(Attendance.user_id == user.id, Attendance.work_date.between(start, end))
        .order_by(Attendance.work_date.desc())
    ).all()
    today = local_now(org).date()
    items = [serialize_attendance(org, r, today) for r in recs]
    work_days = [d for d in working_days_in_month(org, year, month)
                 if (not user.date_of_joining or d >= user.date_of_joining)]
    elapsed = [d for d in work_days if d <= today]
    marked = {r.work_date for r in recs}
    absent = [d.isoformat() for d in elapsed if d not in marked and d != today]
    credit = sum(i["credit"] for i in items)
    return {
        "month": f"{year:04d}-{month:02d}",
        "items": items,
        "summary": {
            "working_days": len(work_days),
            "elapsed_working_days": len(elapsed),
            "present": sum(1 for i in items if i["status"] in ("present", "working")),
            "half_day": sum(1 for i in items if i["status"] == "half_day"),
            "short": sum(1 for i in items if i["status"] == "short"),
            "missed_checkout": sum(1 for i in items if i["status"] == "missed_checkout"),
            "late": sum(1 for i in items if i["is_late"]),
            "absent": len(absent),
            "absent_dates": absent,
            "paid_days": credit,
            "attendance_rate": round(100 * credit / len(elapsed), 1) if elapsed else 0,
        },
    }


@router.get("/me")
def my_attendance(month: str | None = Query(default=None, max_length=7),
                  user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    org = get_org(db)
    now = local_now(org)
    y, m = parse_month(month, now.year, now.month)
    today = _today_record(db, user.id, now.date())
    data = _month_view(db, org, user, y, m)
    data["today"] = serialize_attendance(org, today, now.date()) if today else None
    data["office"] = office_status(org, now)
    data["ping_interval_minutes"] = org.ping_interval_minutes
    return data


@router.get("/employee/{emp_id}")
def employee_attendance(emp_id: int, month: str | None = Query(default=None, max_length=7),
                        hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    user = db.get(User, emp_id)
    if not user or user.role != ROLE_EMPLOYEE:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Employee not found.")
    org = get_org(db)
    now = local_now(org)
    y, m = parse_month(month, now.year, now.month)
    return _month_view(db, org, user, y, m)


@router.get("/day")
def day_board(day: date | None = None, hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    """HR board: everyone's status for a day, with the latest known location."""
    org = get_org(db)
    today = local_now(org).date()
    day = day or today
    employees = db.scalars(select(User).where(User.role == ROLE_EMPLOYEE, User.is_active.is_(True))
                           .order_by(User.full_name)).all()
    recs = {r.user_id: r for r in db.scalars(select(Attendance).where(Attendance.work_date == day)).all()}
    latest_ping_ids = dict(db.execute(
        select(LocationPing.attendance_id, func.max(LocationPing.id))
        .where(LocationPing.attendance_id.in_([r.id for r in recs.values()] or [0]))
        .group_by(LocationPing.attendance_id)
    ).all())
    pings = {p.attendance_id: p for p in db.scalars(
        select(LocationPing).where(LocationPing.id.in_(list(latest_ping_ids.values()) or [0]))).all()}
    rows = []
    for e in employees:
        rec = recs.get(e.id)
        row = {"user": {"id": e.id, "full_name": e.full_name, "employee_code": e.employee_code,
                        "department": e.department, "designation": e.designation}}
        if rec:
            row["record"] = serialize_attendance(org, rec, today)
            p = pings.get(rec.id)
            row["last_location"] = ({"lat": p.lat, "lng": p.lng, "accuracy_m": p.accuracy_m, "distance_m": p.distance_m,
                                     "at": to_local(org, p.at).isoformat()} if p else None)
        else:
            row["record"] = None
            row["last_location"] = None
        rows.append(row)
    counts = {
        "total": len(employees),
        "checked_in": sum(1 for r in rows if r["record"]),
        "late": sum(1 for r in rows if r["record"] and r["record"]["is_late"]),
        "working_now": sum(1 for r in rows if r["record"] and r["record"]["status"] == "working"),
    }
    counts["not_checked_in"] = counts["total"] - counts["checked_in"]
    return {"day": day.isoformat(), "rows": rows, "counts": counts, "office": office_status(org)}


@router.get("/{att_id}/trail")
def trail(att_id: int, user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    rec = db.get(Attendance, att_id)
    if not rec or (user.role != ROLE_HR and rec.user_id != user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Record not found.")
    org = get_org(db)
    pings = db.scalars(select(LocationPing).where(LocationPing.attendance_id == att_id).order_by(LocationPing.at)).all()
    return {"points": [{"lat": p.lat, "lng": p.lng, "accuracy_m": p.accuracy_m, "distance_m": p.distance_m,
                        "at": to_local(org, p.at).isoformat()} for p in pings]}


__all__ = ["router", "DAY_CREDIT", "attendance_status"]
