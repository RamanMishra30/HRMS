"""Business rules: office hours, attendance status and the salary formula.

Every rule marked ASSUMPTION is a guess made for phase one; change it here when the
company confirms its real policy.
"""
from __future__ import annotations

import calendar
import math
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from ..models import Attendance, OrgSettings, SalaryComponent, User

# --------------------------------------------------------------------------- settings / time


def get_org(db: Session) -> OrgSettings:
    org = db.get(OrgSettings, 1)
    if not org:
        org = OrgSettings(id=1)
        db.add(org)
        db.commit()
    return org


def tz(org: OrgSettings) -> ZoneInfo:
    try:
        return ZoneInfo(org.timezone)
    except Exception:
        return ZoneInfo("UTC")


def to_local(org: OrgSettings, utc_naive: datetime | None) -> datetime | None:
    if utc_naive is None:
        return None
    return utc_naive.replace(tzinfo=timezone.utc).astimezone(tz(org))


def local_now(org: OrgSettings) -> datetime:
    return datetime.now(tz(org))


def working_weekdays(org: OrgSettings) -> set[int]:
    return {int(d) for d in (org.working_days or "").split(",") if d.strip().isdigit()}


def office_window(org: OrgSettings, day: date) -> tuple[datetime, datetime]:
    zone = tz(org)
    start = datetime.combine(day, org.office_start, tzinfo=zone)
    end = datetime.combine(day, org.office_end, tzinfo=zone)
    return start, end


def office_status(org: OrgSettings, now: datetime | None = None) -> dict:
    """Is it a working day, and are we inside office hours right now?"""
    now = now or local_now(org)
    day = now.date()
    is_working_day = day.weekday() in working_weekdays(org)
    start, end = office_window(org, day)
    checkin_opens = start - timedelta(minutes=org.early_checkin_minutes)
    return {
        "is_working_day": is_working_day,
        "in_office_hours": is_working_day and start <= now <= end,
        "checkin_open": is_working_day and checkin_opens <= now <= end,
        "office_start": start.isoformat(),
        "office_end": end.isoformat(),
        "checkin_opens": checkin_opens.isoformat(),
        "now": now.isoformat(),
    }


def distance_m(org: OrgSettings, lat: float, lng: float) -> float | None:
    """Great-circle distance from the office, if an office location is set."""
    if org.office_lat is None or org.office_lng is None:
        return None
    r = 6_371_000
    p1, p2 = math.radians(org.office_lat), math.radians(lat)
    dp = p2 - p1
    dl = math.radians(lng - org.office_lng)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.asin(math.sqrt(a)), 1)


# --------------------------------------------------------------------------- attendance status

PRESENT = "present"
HALF_DAY = "half_day"
SHORT = "short"
WORKING = "working"
MISSED_CHECKOUT = "missed_checkout"

DAY_CREDIT = {PRESENT: 1.0, HALF_DAY: 0.5, SHORT: 0.0, WORKING: 1.0, MISSED_CHECKOUT: 0.5}


def attendance_status(org: OrgSettings, rec: Attendance, today: date) -> tuple[str, float | None]:
    """Return (status, hours_worked).

    ASSUMPTIONS:
    - hours >= full_day_hours -> present (1 day), >= half_day_hours -> half day (0.5),
      less -> short (0 days).
    - Today's open record counts as present until the employee checks out.
    - A past day with no check-out counts as a half day (HR can correct later).
    """
    if rec.check_out_at is None:
        if rec.work_date >= today:
            return WORKING, None
        return MISSED_CHECKOUT, None
    hours = (rec.check_out_at - rec.check_in_at).total_seconds() / 3600
    if hours >= org.full_day_hours:
        return PRESENT, round(hours, 2)
    if hours >= org.half_day_hours:
        return HALF_DAY, round(hours, 2)
    return SHORT, round(hours, 2)


def serialize_attendance(org: OrgSettings, rec: Attendance, today: date, include_user: bool = False) -> dict:
    status_, hours = attendance_status(org, rec, today)
    data = {
        "id": rec.id,
        "work_date": rec.work_date.isoformat(),
        "check_in_at": to_local(org, rec.check_in_at).isoformat(),
        "check_out_at": to_local(org, rec.check_out_at).isoformat() if rec.check_out_at else None,
        "is_late": rec.is_late,
        "status": status_,
        "credit": DAY_CREDIT[status_],
        "hours": hours,
        "in_location": {"lat": rec.in_lat, "lng": rec.in_lng, "accuracy_m": rec.in_accuracy_m, "distance_m": rec.in_distance_m},
        "out_location": (
            {"lat": rec.out_lat, "lng": rec.out_lng, "accuracy_m": rec.out_accuracy_m, "distance_m": rec.out_distance_m}
            if rec.out_lat is not None
            else None
        ),
    }
    if include_user:
        data["user"] = {"id": rec.user.id, "full_name": rec.user.full_name, "employee_code": rec.user.employee_code,
                        "department": rec.user.department}
    return data


# --------------------------------------------------------------------------- payroll

TWO = Decimal("0.01")


def _money(x: Decimal) -> Decimal:
    return x.quantize(TWO, rounding=ROUND_HALF_UP)


@dataclass
class PayLine:
    name: str
    kind: str
    full_amount: Decimal
    amount: Decimal
    prorated: bool
    rule: str


@dataclass
class Payslip:
    year: int
    month: int
    working_days: int
    paid_days: float
    lop_days: float
    present_days: int
    half_days: int
    short_days: int
    missed_checkout_days: int
    late_days: int
    earnings: list[PayLine] = field(default_factory=list)
    deductions: list[PayLine] = field(default_factory=list)

    @property
    def gross_full(self) -> Decimal:
        return _money(sum((l.full_amount for l in self.earnings), Decimal("0")))

    @property
    def gross(self) -> Decimal:
        return _money(sum((l.amount for l in self.earnings), Decimal("0")))

    @property
    def total_deductions(self) -> Decimal:
        return _money(sum((l.amount for l in self.deductions), Decimal("0")))

    @property
    def net(self) -> Decimal:
        return _money(max(self.gross - self.total_deductions, Decimal("0")))

    def to_dict(self) -> dict:
        line = lambda l: {  # noqa: E731
            "name": l.name, "kind": l.kind, "full_amount": str(l.full_amount), "amount": str(l.amount),
            "prorated": l.prorated, "rule": l.rule,
        }
        return {
            "month": f"{self.year:04d}-{self.month:02d}",
            "working_days": self.working_days,
            "paid_days": self.paid_days,
            "lop_days": self.lop_days,
            "present_days": self.present_days,
            "half_days": self.half_days,
            "short_days": self.short_days,
            "missed_checkout_days": self.missed_checkout_days,
            "late_days": self.late_days,
            "earnings": [line(l) for l in self.earnings],
            "deductions": [line(l) for l in self.deductions],
            "gross_full": str(self.gross_full),
            "gross": str(self.gross),
            "total_deductions": str(self.total_deductions),
            "net": str(self.net),
            "formula": "Prorated amount = monthly amount x paid days / working days in month",
        }


def working_days_in_month(org: OrgSettings, year: int, month: int, joined: date | None = None) -> list[date]:
    days = calendar.monthrange(year, month)[1]
    allowed = working_weekdays(org)
    result = []
    for d in range(1, days + 1):
        day = date(year, month, d)
        if day.weekday() in allowed:
            result.append(day)
    return result


def compute_payslip(db: Session, org: OrgSettings, user: User, year: int, month: int) -> Payslip:
    """Monthly salary, prorated by attendance.

    ASSUMPTIONS (phase one, confirm with the company):
    - Working days = days in the month that fall on the configured working weekdays.
      Public holidays and paid leave are not modelled yet.
    - Days before the joining date are not counted as loss of pay (they are left out of
      both paid and working days, so a mid-month joiner is paid for their own period).
    - Paid days = present days + 0.5 x half days (+ 0.5 for a missed check-out).
    - Components marked "prorate" are multiplied by paid days / working days.
      Percent-of-basic components use the full (unprorated) basic, then are prorated
      themselves, so e.g. PF at 12% follows earned basic.
    """
    all_days = working_days_in_month(org, year, month)
    if user.date_of_joining:
        all_days = [d for d in all_days if d >= user.date_of_joining]
    working = len(all_days)

    start = date(year, month, 1)
    end = date(year, month, calendar.monthrange(year, month)[1])
    records = (
        db.query(Attendance)
        .filter(Attendance.user_id == user.id, Attendance.work_date >= start, Attendance.work_date <= end)
        .all()
    )
    today = local_now(org).date()
    counts = {PRESENT: 0, HALF_DAY: 0, SHORT: 0, WORKING: 0, MISSED_CHECKOUT: 0}
    paid = 0.0
    late = 0
    for rec in records:
        st, _ = attendance_status(org, rec, today)
        counts[st] += 1
        paid += DAY_CREDIT[st]
        late += 1 if rec.is_late else 0
    paid = min(paid, float(working))
    ratio = Decimal(str(paid)) / Decimal(working) if working else Decimal("0")

    comps: list[SalaryComponent] = list(user.salary_components)
    basic = next((c for c in comps if c.is_basic), None)
    basic_full = Decimal(basic.value) if basic else Decimal("0")

    slip = Payslip(
        year=year, month=month, working_days=working, paid_days=paid, lop_days=max(working - paid, 0),
        present_days=counts[PRESENT] + counts[WORKING], half_days=counts[HALF_DAY], short_days=counts[SHORT],
        missed_checkout_days=counts[MISSED_CHECKOUT], late_days=late,
    )
    for c in comps:
        if c.calc == "percent_basic":
            full = _money(basic_full * Decimal(c.value) / Decimal(100))
            pct = format(Decimal(c.value), "f")
            pct = pct.rstrip("0").rstrip(".") if "." in pct else pct
            rule = f"{pct}% of basic"
        else:
            full = _money(Decimal(c.value))
            rule = "fixed monthly"
        amount = _money(full * ratio) if c.prorate else full
        if c.prorate:
            rule += ", prorated"
        line = PayLine(c.name, c.kind, full, amount, c.prorate, rule)
        (slip.earnings if c.kind == "earning" else slip.deductions).append(line)
    return slip


DEFAULT_STRUCTURE = [
    # name, kind, calc, value, is_basic, prorate
    ("Basic Pay", "earning", "fixed", None, True, True),
    ("House Rent Allowance (HRA)", "earning", "percent_basic", Decimal("40"), False, True),
    ("Conveyance Allowance", "earning", "fixed", Decimal("1600"), False, True),
    ("Special Allowance", "earning", "fixed", None, False, True),
    ("Provident Fund (PF)", "deduction", "percent_basic", Decimal("12"), False, True),
    ("Professional Tax", "deduction", "fixed", Decimal("200"), False, False),
]


def default_components(monthly_gross: Decimal) -> list[dict]:
    """ASSUMPTION: a common Indian split used only as a starting point HR can edit:
    Basic 50% of gross, HRA 40% of basic, conveyance 1,600, special allowance = rest,
    PF 12% of basic, professional tax 200 (not prorated)."""
    gross = _money(Decimal(monthly_gross))
    basic = _money(gross * Decimal("0.5"))
    hra = _money(basic * Decimal("0.4"))
    conv = min(Decimal("1600"), max(gross - basic - hra, Decimal("0")))
    special = _money(max(gross - basic - hra - conv, Decimal("0")))
    values = {"Basic Pay": basic, "Special Allowance": special, "Conveyance Allowance": conv}
    out = []
    for i, (name, kind, calc, value, is_basic, prorate) in enumerate(DEFAULT_STRUCTURE):
        out.append({
            "name": name, "kind": kind, "calc": calc, "value": str(values.get(name, value)),
            "is_basic": is_basic, "prorate": prorate, "sort_order": i,
        })
    return out
