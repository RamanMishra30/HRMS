from __future__ import annotations

from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import ROLE_EMPLOYEE, User
from ..security import get_active_user, require_hr
from ..services.rules import compute_payslip, get_org, local_now
from .common import parse_month, user_out

router = APIRouter(prefix="/api/payroll", tags=["payroll"])


@router.get("/me")
def my_payslip(month: str | None = Query(default=None, max_length=7),
               user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    if user.role != ROLE_EMPLOYEE:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Payslips are for employees.")
    org = get_org(db)
    now = local_now(org)
    y, m = parse_month(month, now.year, now.month)
    slip = compute_payslip(db, org, user, y, m)
    return {"employee": user_out(user), "company": org.company_name, "payslip": slip.to_dict(),
            "has_structure": bool(user.salary_components)}


@router.get("/employee/{emp_id}")
def employee_payslip(emp_id: int, month: str | None = Query(default=None, max_length=7),
                     hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    user = db.get(User, emp_id)
    if not user or user.role != ROLE_EMPLOYEE:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Employee not found.")
    org = get_org(db)
    now = local_now(org)
    y, m = parse_month(month, now.year, now.month)
    return {"employee": user_out(user), "company": org.company_name,
            "payslip": compute_payslip(db, org, user, y, m).to_dict(), "has_structure": bool(user.salary_components)}


@router.get("/summary")
def payroll_summary(month: str | None = Query(default=None, max_length=7),
                    hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    org = get_org(db)
    now = local_now(org)
    y, m = parse_month(month, now.year, now.month)
    employees = db.scalars(select(User).where(User.role == ROLE_EMPLOYEE, User.is_active.is_(True))
                           .order_by(User.full_name)).all()
    rows, totals = [], {"gross_full": Decimal(0), "gross": Decimal(0), "deductions": Decimal(0), "net": Decimal(0)}
    for e in employees:
        s = compute_payslip(db, org, e, y, m)
        rows.append({
            "user": {"id": e.id, "full_name": e.full_name, "employee_code": e.employee_code, "department": e.department},
            "working_days": s.working_days, "paid_days": s.paid_days, "lop_days": s.lop_days,
            "gross_full": str(s.gross_full), "gross": str(s.gross), "deductions": str(s.total_deductions),
            "net": str(s.net), "has_structure": bool(e.salary_components),
        })
        totals["gross_full"] += s.gross_full
        totals["gross"] += s.gross
        totals["deductions"] += s.total_deductions
        totals["net"] += s.net
    return {"month": f"{y:04d}-{m:02d}", "rows": rows, "totals": {k: str(v) for k, v in totals.items()}}
