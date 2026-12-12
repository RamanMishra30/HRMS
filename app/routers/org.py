from __future__ import annotations

from datetime import date
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import ROLE_EMPLOYEE, Attendance, Task, User, utcnow
from ..schemas import OrgSettingsIn
from ..security import get_active_user, require_hr
from ..services.rules import get_org, local_now, office_status

router = APIRouter(prefix="/api", tags=["settings"])


def _org_out(org) -> dict:  # noqa: ANN001
    return {
        "company_name": org.company_name, "timezone": org.timezone,
        "office_start": org.office_start.strftime("%H:%M"), "office_end": org.office_end.strftime("%H:%M"),
        "early_checkin_minutes": org.early_checkin_minutes, "grace_minutes": org.grace_minutes,
        "working_days": [int(d) for d in org.working_days.split(",") if d],
        "full_day_hours": org.full_day_hours, "half_day_hours": org.half_day_hours,
        "office_lat": org.office_lat, "office_lng": org.office_lng,
        "geofence_radius_m": org.geofence_radius_m, "enforce_geofence": org.enforce_geofence,
        "ping_interval_minutes": org.ping_interval_minutes,
    }


@router.get("/settings")
def get_settings_(user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    org = get_org(db)
    return {"settings": _org_out(org), "office": office_status(org)}


@router.put("/settings")
def put_settings(body: OrgSettingsIn, hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    try:
        ZoneInfo(body.timezone)
    except Exception:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown time zone, e.g. use Asia/Kolkata.")
    if body.office_end <= body.office_start:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Office end must be after office start.")
    if body.half_day_hours > body.full_day_hours:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Half-day hours cannot exceed full-day hours.")
    if body.enforce_geofence and (body.office_lat is None or body.office_lng is None or not body.geofence_radius_m):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Set the office location and radius to enforce it.")
    org = get_org(db)
    data = body.model_dump()
    data["working_days"] = ",".join(str(d) for d in data["working_days"])
    for k, v in data.items():
        setattr(org, k, v)
    db.commit()
    return {"settings": _org_out(org), "office": office_status(org)}


@router.get("/dashboard")
def dashboard(user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    org = get_org(db)
    today = local_now(org).date()
    if user.role == ROLE_EMPLOYEE:
        return {"role": "employee", "office": office_status(org)}
    total = db.scalar(select(func.count()).select_from(User).where(User.role == ROLE_EMPLOYEE, User.is_active.is_(True))) or 0
    checked_in = db.scalar(select(func.count()).select_from(Attendance).where(Attendance.work_date == today)) or 0
    late = db.scalar(select(func.count()).select_from(Attendance)
                     .where(Attendance.work_date == today, Attendance.is_late.is_(True))) or 0
    open_tasks = db.scalar(select(func.count()).select_from(Task).where(Task.status != "completed")) or 0
    overdue = db.scalar(select(func.count()).select_from(Task)
                        .where(Task.status != "completed", Task.deadline < utcnow())) or 0
    done = db.scalar(select(func.count()).select_from(Task).where(Task.status == "completed")) or 0
    # Last 7 days check-in counts for the sparkline chart.
    trend = []
    for i in range(6, -1, -1):
        d = date.fromordinal(today.toordinal() - i)
        n = db.scalar(select(func.count()).select_from(Attendance).where(Attendance.work_date == d)) or 0
        trend.append({"day": d.isoformat(), "count": n})
    return {
        "role": "hr", "office": office_status(org),
        "stats": {"employees": total, "checked_in": checked_in, "late": late, "absent": max(total - checked_in, 0),
                  "open_tasks": open_tasks, "overdue_tasks": overdue, "completed_tasks": done},
        "trend": trend,
    }
