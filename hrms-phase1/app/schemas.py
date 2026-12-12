from __future__ import annotations

from datetime import date, datetime, time
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

Str = lambda mx, mn=1: Field(min_length=mn, max_length=mx)  # noqa: E731


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


# --------------------------------------------------------------------------- auth

class HRSignupIn(StrictModel):
    company_name: str = Str(120)
    full_name: str = Str(120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=64)
    signup_code: str = Field(default="", max_length=128)


class LoginIn(StrictModel):
    login_id: str = Str(255)
    password: str = Field(min_length=1, max_length=128)


class ChangePasswordIn(StrictModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=64)


# --------------------------------------------------------------------------- employees

class SalaryComponentIn(StrictModel):
    name: str = Str(60)
    kind: Literal["earning", "deduction"]
    calc: Literal["fixed", "percent_basic"]
    value: Decimal = Field(ge=0, le=Decimal("100000000"), max_digits=12, decimal_places=2)
    is_basic: bool = False
    prorate: bool = True


class SalaryStructureIn(StrictModel):
    components: list[SalaryComponentIn] = Field(max_length=30)


class EmployeeCreateIn(StrictModel):
    full_name: str = Str(120)
    email: EmailStr
    login_id: str | None = Field(default=None, max_length=64, pattern=r"^[A-Za-z0-9._-]{3,64}$")
    employee_code: str = Field(min_length=1, max_length=32, pattern=r"^[A-Za-z0-9._-]+$")
    phone: str | None = Field(default=None, max_length=32)
    department: str | None = Field(default=None, max_length=80)
    designation: str | None = Field(default=None, max_length=80)
    date_of_joining: date | None = None
    monthly_gross: Decimal | None = Field(default=None, ge=0, le=Decimal("100000000"))
    components: list[SalaryComponentIn] | None = Field(default=None, max_length=30)


class EmployeeUpdateIn(StrictModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=32)
    department: str | None = Field(default=None, max_length=80)
    designation: str | None = Field(default=None, max_length=80)
    date_of_joining: date | None = None
    is_active: bool | None = None


class HRCreateIn(StrictModel):
    full_name: str = Str(120)
    email: EmailStr
    login_id: str | None = Field(default=None, max_length=64, pattern=r"^[A-Za-z0-9._-]{3,64}$")


# --------------------------------------------------------------------------- attendance

class LocationIn(StrictModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    accuracy: float | None = Field(default=None, ge=0, le=100000)


# --------------------------------------------------------------------------- tasks

class TaskCreateIn(StrictModel):
    title: str = Str(160)
    description: str | None = Field(default=None, max_length=4000)
    priority: Literal["low", "medium", "high"] = "medium"
    deadline: datetime  # local time of the company (no zone) or ISO with zone


class TaskUpdateIn(StrictModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=4000)
    priority: Literal["low", "medium", "high"] | None = None
    deadline: datetime | None = None
    status: Literal["pending", "in_progress"] | None = None


class TaskCommentIn(StrictModel):
    comment: str = Str(2000)


# --------------------------------------------------------------------------- settings

class OrgSettingsIn(StrictModel):
    company_name: str = Str(120)
    timezone: str = Str(64)
    office_start: time
    office_end: time
    early_checkin_minutes: int = Field(ge=0, le=240)
    grace_minutes: int = Field(ge=0, le=240)
    working_days: list[int] = Field(min_length=1, max_length=7)
    full_day_hours: float = Field(gt=0, le=24)
    half_day_hours: float = Field(gt=0, le=24)
    office_lat: float | None = Field(default=None, ge=-90, le=90)
    office_lng: float | None = Field(default=None, ge=-180, le=180)
    geofence_radius_m: int | None = Field(default=None, ge=10, le=100000)
    enforce_geofence: bool = False
    ping_interval_minutes: int = Field(ge=5, le=120)

    @field_validator("working_days")
    @classmethod
    def _days(cls, v: list[int]) -> list[int]:
        if any(d < 0 or d > 6 for d in v):
            raise ValueError("Weekdays are 0 (Monday) to 6 (Sunday).")
        return sorted(set(v))
