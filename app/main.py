"""PulseHR phase one: FastAPI application entry point.

Run locally:   uvicorn app.main:app --reload
On Render:     see render.yaml (uvicorn with --proxy-headers)
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from starlette.exceptions import HTTPException as StarletteHTTPException

from .config import get_settings
from .db import Base, SessionLocal, engine
from .routers import attendance, auth, chatbot, employees, org, payroll, tasks
from .services.rules import get_org

settings = get_settings()
log = logging.getLogger("hrms")
STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
MAX_BODY_BYTES = int(settings.max_upload_mb * 1024 * 1024) * 3 + 1024 * 1024


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Phase one creates tables on start-up. Move to Alembic migrations before phase two.
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        get_org(db)
    if not settings.is_dev and not settings.uses_mysql:
        log.warning("Running in production mode on SQLite. Set TIDB_* or DATABASE_URL.")
    if not settings.hr_signup_code:
        log.warning("HR_SIGNUP_CODE is not set: only the very first HR can sign up.")
    yield


app = FastAPI(
    title=settings.app_name,
    lifespan=lifespan,
    docs_url="/api/docs" if settings.is_dev else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if settings.is_dev else None,
)

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: https://*.tile.openstreetmap.org; connect-src 'self'; font-src 'self'; "
    "frame-src https://www.openstreetmap.org; object-src 'none'; base-uri 'none'; form-action 'self'; "
    "frame-ancestors 'none'"
)


@app.middleware("http")
async def security_middleware(request: Request, call_next):
    # 1) Reject oversized bodies early.
    length = request.headers.get("content-length")
    if length and length.isdigit() and int(length) > MAX_BODY_BYTES:
        return JSONResponse({"detail": "Request is too large."}, status_code=413)

    # 2) Cross-site request check for every state-changing request (defence in depth with CSRF tokens).
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin") or request.headers.get("referer")
        if origin:
            host = request.headers.get("x-forwarded-host") or request.headers.get("host", "")
            if urlsplit(origin).netloc != host:
                return JSONResponse({"detail": "Cross-site request blocked."}, status_code=403)

    response = await call_next(request)

    # 3) Security headers on every response.
    h = response.headers
    h.setdefault("Content-Security-Policy", CSP)
    h["X-Content-Type-Options"] = "nosniff"
    h["X-Frame-Options"] = "DENY"
    h["Referrer-Policy"] = "strict-origin-when-cross-origin"
    h["Permissions-Policy"] = "geolocation=(self), camera=(), microphone=(), payment=()"
    h["Cross-Origin-Opener-Policy"] = "same-origin"
    if settings.cookie_secure:
        h["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    if request.url.path.startswith("/api/"):
        h["Cache-Control"] = "no-store"
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(_: Request, exc: RequestValidationError):
    first = exc.errors()[0] if exc.errors() else {}
    field = ".".join(str(p) for p in first.get("loc", [])[1:]) or "input"
    msg = first.get("msg", "Invalid input").removeprefix("Value error, ")
    return JSONResponse({"detail": f"{field}: {msg}"}, status_code=422)


@app.exception_handler(StarletteHTTPException)
async def http_handler(request: Request, exc: StarletteHTTPException):
    if exc.status_code == 404 and not request.url.path.startswith("/api/"):
        return FileResponse(STATIC_DIR / "index.html")
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code, headers=getattr(exc, "headers", None))


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception):  # never leak stack traces to the browser
    log.exception("Unhandled error", exc_info=exc)
    return JSONResponse({"detail": "Something went wrong. Please try again."}, status_code=500)


for r in (auth.router, employees.router, attendance.router, payroll.router, tasks.router, org.router, chatbot.router):
    app.include_router(r)


@app.get("/healthz", include_in_schema=False)
def healthz() -> dict:
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    return {"ok": True}


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")
