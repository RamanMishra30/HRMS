from __future__ import annotations

from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import ROLE_EMPLOYEE, ROLE_HR, SalaryComponent, User, UserSession
from ..schemas import EmployeeCreateIn, EmployeeUpdateIn, HRCreateIn, SalaryComponentIn, SalaryStructureIn
from ..security import generate_temp_password, hash_password, require_hr
from ..services.rules import default_components
from .common import user_out

router = APIRouter(prefix="/api", tags=["employees"])


def _components_out(user: User) -> list[dict]:
    return [
        {"id": c.id, "name": c.name, "kind": c.kind, "calc": c.calc, "value": str(c.value),
         "is_basic": c.is_basic, "prorate": c.prorate, "sort_order": c.sort_order}
        for c in user.salary_components
    ]


def _validate_structure(items: list[SalaryComponentIn]) -> None:
    basics = [c for c in items if c.is_basic]
    if items and len(basics) != 1:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Mark exactly one component as Basic Pay.")
    for c in items:
        if c.is_basic and (c.kind != "earning" or c.calc != "fixed"):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Basic Pay must be a fixed earning.")
        if c.calc == "percent_basic" and c.value > 100:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{c.name}: a percentage cannot exceed 100.")


def _set_components(db: Session, user: User, items: list[SalaryComponentIn] | list[dict]) -> None:
    user.salary_components.clear()
    db.flush()
    for i, c in enumerate(items):
        data = c.model_dump() if hasattr(c, "model_dump") else dict(c)
        data.pop("sort_order", None)
        data["value"] = Decimal(str(data["value"]))
        user.salary_components.append(SalaryComponent(sort_order=i, **data))


def _get_employee(db: Session, emp_id: int) -> User:
    user = db.get(User, emp_id)
    if not user or user.role != ROLE_EMPLOYEE:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Employee not found.")
    return user


def _ensure_unique(db: Session, email: str, login_id: str, code: str | None, exclude_id: int | None = None) -> None:
    conds = [User.email == email, User.login_id == login_id, User.login_id == email, User.email == login_id]
    if code:
        conds.append(User.employee_code == code)
    q = select(User).where(or_(*conds))
    if exclude_id:
        q = q.where(User.id != exclude_id)
    clash = db.scalar(q)
    if clash:
        raise HTTPException(status.HTTP_409_CONFLICT, "Email, login ID or employee code is already in use.")


@router.get("/employees")
def list_employees(
    q: str | None = Query(default=None, max_length=80),
    include_inactive: bool = False,
    hr: User = Depends(require_hr), db: Session = Depends(get_db),
) -> dict:
    stmt = select(User).where(User.role == ROLE_EMPLOYEE)
    if not include_inactive:
        stmt = stmt.where(User.is_active.is_(True))
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(User.full_name.ilike(like), User.email.ilike(like), User.employee_code.ilike(like),
                              User.department.ilike(like)))
    users = db.scalars(stmt.order_by(User.full_name)).all()
    return {"items": [user_out(u) for u in users]}


@router.post("/employees", status_code=201)
def create_employee(body: EmployeeCreateIn, hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    email = body.email.lower()
    login_id = (body.login_id or body.employee_code).lower()
    code = body.employee_code.upper()
    _ensure_unique(db, email, login_id, code)
    temp = generate_temp_password()
    user = User(
        role=ROLE_EMPLOYEE, login_id=login_id, email=email, password_hash=hash_password(temp),
        full_name=body.full_name, phone=body.phone, department=body.department, designation=body.designation,
        employee_code=code, date_of_joining=body.date_of_joining, must_change_password=True, created_by_id=hr.id,
    )
    db.add(user)
    db.flush()
    if body.components:
        _validate_structure(body.components)
        _set_components(db, user, body.components)
    elif body.monthly_gross:
        _set_components(db, user, default_components(body.monthly_gross))
    db.commit()
    db.refresh(user)
    return {
        "employee": user_out(user),
        "components": _components_out(user),
        "credentials": {"login_id": user.login_id, "temporary_password": temp},
    }


@router.get("/employees/{emp_id}")
def get_employee(emp_id: int, hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    user = _get_employee(db, emp_id)
    return {"employee": user_out(user), "components": _components_out(user)}


@router.patch("/employees/{emp_id}")
def update_employee(emp_id: int, body: EmployeeUpdateIn, hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    user = _get_employee(db, emp_id)
    data = body.model_dump(exclude_unset=True)
    if "email" in data and data["email"]:
        data["email"] = data["email"].lower()
        _ensure_unique(db, data["email"], user.login_id, None, exclude_id=user.id)
    for k, v in data.items():
        setattr(user, k, v)
    if data.get("is_active") is False:
        db.execute(delete(UserSession).where(UserSession.user_id == user.id))
    db.commit()
    return {"employee": user_out(user)}


@router.post("/employees/{emp_id}/reset-password")
def reset_password(emp_id: int, hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    user = _get_employee(db, emp_id)
    temp = generate_temp_password()
    user.password_hash = hash_password(temp)
    user.must_change_password = True
    user.failed_logins = 0
    user.locked_until = None
    db.execute(delete(UserSession).where(UserSession.user_id == user.id))
    db.commit()
    return {"credentials": {"login_id": user.login_id, "temporary_password": temp}}


@router.get("/employees/{emp_id}/salary-structure")
def get_structure(emp_id: int, hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    return {"components": _components_out(_get_employee(db, emp_id))}


@router.put("/employees/{emp_id}/salary-structure")
def put_structure(emp_id: int, body: SalaryStructureIn, hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    user = _get_employee(db, emp_id)
    _validate_structure(body.components)
    _set_components(db, user, body.components)
    db.commit()
    db.refresh(user)
    return {"components": _components_out(user)}


@router.get("/salary-structure/suggest")
def suggest_structure(gross: Decimal = Query(ge=0, le=Decimal("100000000")), hr: User = Depends(require_hr)) -> dict:
    return {"components": default_components(gross)}


# --------------------------------------------------------------------------- HR users

@router.get("/hr-users")
def list_hr(hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    users = db.scalars(select(User).where(User.role == ROLE_HR).order_by(User.full_name)).all()
    return {"items": [user_out(u) for u in users]}


@router.post("/hr-users", status_code=201)
def create_hr(body: HRCreateIn, hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    email = body.email.lower()
    login_id = (body.login_id or email).lower()
    _ensure_unique(db, email, login_id, None)
    temp = generate_temp_password()
    user = User(role=ROLE_HR, login_id=login_id, email=email, password_hash=hash_password(temp),
                full_name=body.full_name, designation="HR", must_change_password=True, created_by_id=hr.id)
    db.add(user)
    db.commit()
    return {"user": user_out(user), "credentials": {"login_id": login_id, "temporary_password": temp}}
