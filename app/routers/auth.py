from __future__ import annotations

import hmac

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..models import ROLE_HR, User, UserSession, utcnow
from ..schemas import ChangePasswordIn, HRSignupIn, LoginIn
from ..security import (
    burn_password_check,
    clear_session_cookie,
    create_session,
    get_current_session,
    hash_password,
    is_locked,
    limiter,
    client_ip,
    rate_limit,
    register_failed_login,
    validate_password_strength,
    verify_password,
)
from ..services.rules import get_org, office_status
from .common import user_out

router = APIRouter(prefix="/api/auth", tags=["auth"])
settings = get_settings()


@router.get("/signup-status")
def signup_status(db: Session = Depends(get_db)) -> dict:
    hr_count = db.scalar(select(func.count()).select_from(User).where(User.role == ROLE_HR)) or 0
    return {
        "first_hr_pending": hr_count == 0,
        "code_required": bool(settings.hr_signup_code) or hr_count > 0,
        "signup_open": bool(settings.hr_signup_code) or hr_count == 0,
    }


@router.post("/hr-signup", status_code=201, dependencies=[Depends(rate_limit("signup", 5, 3600))])
def hr_signup(body: HRSignupIn, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    hr_count = db.scalar(select(func.count()).select_from(User).where(User.role == ROLE_HR)) or 0
    if settings.hr_signup_code:
        if not hmac.compare_digest(body.signup_code.encode(), settings.hr_signup_code.encode()):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "The HR signup code is not correct.")
    elif hr_count > 0:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "HR signup is closed. Ask an existing HR to create your account.",
        )
    validate_password_strength(body.password)
    email = body.email.lower()
    if db.scalar(select(User).where(or_(User.email == email, User.login_id == email))):
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists.")

    user = User(
        role=ROLE_HR, login_id=email, email=email, password_hash=hash_password(body.password),
        full_name=body.full_name, designation="HR",
    )
    db.add(user)
    org = get_org(db)
    if hr_count == 0:
        org.company_name = body.company_name
    db.commit()
    sess = create_session(db, user, request, response)
    return {"user": user_out(user), "csrf_token": sess.csrf_token}


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    ident = body.login_id.strip().lower()
    limiter.check(f"login-ip:{client_ip(request)}", 20, 300)
    limiter.check(f"login-id:{ident}", 8, 300)
    user = db.scalar(select(User).where(or_(User.login_id == ident, User.email == ident)))
    generic = HTTPException(status.HTTP_401_UNAUTHORIZED, "Login ID or password is incorrect.")
    if not user:
        burn_password_check(body.password)
        raise generic
    if is_locked(user):
        raise HTTPException(status.HTTP_423_LOCKED, "Account temporarily locked after failed attempts. Try again in 15 minutes.")
    if not verify_password(body.password, user.password_hash):
        register_failed_login(db, user)
        raise generic
    if not user.is_active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This account is deactivated. Contact HR.")
    user.failed_logins = 0
    user.locked_until = None
    db.commit()
    sess = create_session(db, user, request, response)
    return {"user": user_out(user), "csrf_token": sess.csrf_token}


@router.post("/logout")
def logout(response: Response, sess: UserSession = Depends(get_current_session), db: Session = Depends(get_db)) -> dict:
    db.execute(delete(UserSession).where(UserSession.id == sess.id))
    db.commit()
    clear_session_cookie(response)
    return {"ok": True}


@router.get("/me")
def me(sess: UserSession = Depends(get_current_session), db: Session = Depends(get_db)) -> dict:
    org = get_org(db)
    return {
        "user": user_out(sess.user),
        "csrf_token": sess.csrf_token,
        "org": {"company_name": org.company_name, "timezone": org.timezone,
                "ping_interval_minutes": org.ping_interval_minutes},
        "office": office_status(org),
    }


@router.post("/change-password", dependencies=[Depends(rate_limit("chpwd", 10, 600))])
def change_password(
    body: ChangePasswordIn, request: Request, response: Response,
    sess: UserSession = Depends(get_current_session), db: Session = Depends(get_db),
) -> dict:
    user = sess.user
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is incorrect.")
    if body.current_password == body.new_password:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Choose a password different from the current one.")
    validate_password_strength(body.new_password)
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    # Sign out every session (other devices too), then start a fresh one here.
    db.execute(delete(UserSession).where(UserSession.user_id == user.id))
    db.commit()
    new_sess = create_session(db, user, request, response)
    return {"user": user_out(user), "csrf_token": new_sess.csrf_token}


__all__ = ["router", "utcnow"]
