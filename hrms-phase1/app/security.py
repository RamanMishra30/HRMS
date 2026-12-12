"""Authentication, sessions, CSRF protection and rate limiting."""
from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import string
import threading
import time as _time
from collections import defaultdict, deque
from datetime import datetime, timedelta

import bcrypt
from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .models import ROLE_HR, User, UserSession, utcnow

settings = get_settings()

SESSION_COOKIE = "hrms_session"
CSRF_HEADER = "X-CSRF-Token"
MAX_FAILED_LOGINS = 5
LOCKOUT_MINUTES = 15

# --------------------------------------------------------------------------- passwords

_PASSWORD_RULE = re.compile(r"^(?=.*[A-Za-z])(?=.*\d).{8,64}$")


def validate_password_strength(password: str) -> None:
    if not _PASSWORD_RULE.match(password or ""):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "Password must be 8-64 characters and contain at least one letter and one number.",
        )
    if len(password.encode("utf-8")) > 72:  # bcrypt input limit
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Password is too long.")


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("ascii")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8")[:72], password_hash.encode("ascii"))
    except (ValueError, TypeError):
        return False


# Used to spend the same time when a login ID does not exist (prevents user enumeration).
_DUMMY_HASH = hash_password("timing-equaliser-0")


def burn_password_check(password: str) -> None:
    verify_password(password, _DUMMY_HASH)


def generate_temp_password(length: int = 12) -> str:
    alphabet = string.ascii_letters + string.digits
    symbols = "@#$%&*!?"
    while True:
        chars = [secrets.choice(alphabet) for _ in range(length - 2)]
        chars += [secrets.choice(symbols), secrets.choice(string.digits)]
        secrets.SystemRandom().shuffle(chars)
        pwd = "".join(chars)
        if any(c.islower() for c in pwd) and any(c.isupper() for c in pwd):
            return pwd


# --------------------------------------------------------------------------- rate limiting


class RateLimiter:
    """In-memory sliding window limiter.

    Fine for a single Render instance. If you scale to several instances, move this to
    Redis (see README) so that limits are shared.
    """

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str, limit: int, window_seconds: int) -> None:
        now = _time.monotonic()
        with self._lock:
            hits = self._hits[key]
            while hits and hits[0] <= now - window_seconds:
                hits.popleft()
            if len(hits) >= limit:
                retry = int(window_seconds - (now - hits[0])) + 1
                raise HTTPException(
                    status.HTTP_429_TOO_MANY_REQUESTS,
                    "Too many attempts. Please wait and try again.",
                    headers={"Retry-After": str(retry)},
                )
            hits.append(now)
            if len(self._hits) > 50_000:  # crude memory guard
                self._hits.clear()

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()


def client_ip(request: Request) -> str:
    # Uvicorn runs with --proxy-headers on Render, so request.client is the real client.
    return request.client.host if request.client else "unknown"


def rate_limit(name: str, limit: int, window_seconds: int):
    def dependency(request: Request) -> None:
        limiter.check(f"{name}:{client_ip(request)}", limit, window_seconds)

    return dependency


# --------------------------------------------------------------------------- sessions


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def create_session(db: Session, user: User, request: Request, response: Response) -> UserSession:
    token = secrets.token_urlsafe(32)
    now = utcnow()
    sess = UserSession(
        token_hash=_hash_token(token),
        csrf_token=secrets.token_urlsafe(32),
        user_id=user.id,
        created_at=now,
        last_seen_at=now,
        expires_at=now + timedelta(hours=settings.session_hours),
        ip=client_ip(request)[:64],
        user_agent=(request.headers.get("user-agent") or "")[:255],
    )
    db.add(sess)
    # Housekeeping: drop this user's expired sessions.
    db.execute(delete(UserSession).where(UserSession.user_id == user.id, UserSession.expires_at < now))
    db.commit()
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=settings.session_hours * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
    return sess


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE, path="/", secure=settings.cookie_secure, httponly=True, samesite="lax")


def _load_session(request: Request, db: Session) -> UserSession | None:
    token = request.cookies.get(SESSION_COOKIE)
    if not token or len(token) > 128:
        return None
    sess = db.scalar(select(UserSession).where(UserSession.token_hash == _hash_token(token)))
    if not sess:
        return None
    now = utcnow()
    idle_limit = timedelta(minutes=settings.session_idle_minutes)
    if sess.expires_at < now or now - sess.last_seen_at > idle_limit or not sess.user.is_active:
        db.delete(sess)
        db.commit()
        return None
    if now - sess.last_seen_at > timedelta(minutes=1):
        sess.last_seen_at = now
        db.commit()
    return sess


def get_current_session(request: Request, db: Session = Depends(get_db)) -> UserSession:
    sess = _load_session(request, db)
    if not sess:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Please sign in.")
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        sent = request.headers.get(CSRF_HEADER, "")
        if not sent or not hmac.compare_digest(sent, sess.csrf_token):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Security token missing or invalid. Reload the page.")
    request.state.user = sess.user
    return sess


def get_current_user(sess: UserSession = Depends(get_current_session)) -> User:
    return sess.user


def get_active_user(user: User = Depends(get_current_user)) -> User:
    """A signed-in user who has already replaced their temporary password."""
    if user.must_change_password:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Please change your temporary password first.")
    return user


def require_hr(user: User = Depends(get_active_user)) -> User:
    if user.role != ROLE_HR:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "HR access only.")
    return user


def register_failed_login(db: Session, user: User) -> None:
    user.failed_logins = (user.failed_logins or 0) + 1
    if user.failed_logins >= MAX_FAILED_LOGINS:
        user.locked_until = utcnow() + timedelta(minutes=LOCKOUT_MINUTES)
        user.failed_logins = 0
    db.commit()


def is_locked(user: User, now: datetime | None = None) -> bool:
    return bool(user.locked_until and user.locked_until > (now or utcnow()))
