from __future__ import annotations

from collections.abc import Iterator

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings

settings = get_settings()

engine_kwargs: dict = {"pool_pre_ping": True}
if settings.uses_mysql:
    # TiDB Cloud requires TLS. pool_recycle avoids idle connections being dropped.
    connect_args = {}
    if settings.db_ssl_ca:
        connect_args["ssl"] = {"ca": settings.db_ssl_ca}
    engine_kwargs.update(pool_recycle=280, pool_size=5, max_overflow=5, connect_args=connect_args)
elif settings.database_url.startswith("sqlite"):
    engine_kwargs["connect_args"] = {"check_same_thread": False}

engine = create_engine(settings.database_url, **engine_kwargs)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
