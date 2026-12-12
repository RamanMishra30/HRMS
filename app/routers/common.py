from __future__ import annotations

import re

from fastapi import HTTPException, status

from ..models import User


def user_out(u: User) -> dict:
    return {
        "id": u.id,
        "role": u.role,
        "login_id": u.login_id,
        "email": u.email,
        "full_name": u.full_name,
        "phone": u.phone,
        "department": u.department,
        "designation": u.designation,
        "employee_code": u.employee_code,
        "date_of_joining": u.date_of_joining.isoformat() if u.date_of_joining else None,
        "is_active": u.is_active,
        "must_change_password": u.must_change_password,
        "created_at": u.created_at.isoformat() + "Z" if u.created_at else None,
    }


_MONTH = re.compile(r"^(\d{4})-(\d{2})$")


def parse_month(value: str | None, default_year: int, default_month: int) -> tuple[int, int]:
    if not value:
        return default_year, default_month
    m = _MONTH.match(value)
    if not m or not (1 <= int(m.group(2)) <= 12) or not (2000 <= int(m.group(1)) <= 2100):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Month must look like 2026-12.")
    return int(m.group(1)), int(m.group(2))
