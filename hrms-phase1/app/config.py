"""Application settings, read from environment variables.

Every secret comes from the environment (Render dashboard or a local .env file).
Nothing secret is ever hard-coded in the repository.
"""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote_plus


def _load_dotenv() -> None:
    """Tiny .env loader for local development (no extra dependency)."""
    env_file = Path(__file__).resolve().parent.parent / ".env"
    if not env_file.exists():
        return
    for raw in env_file.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()


def _bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


class Settings:
    def __init__(self) -> None:
        self.env = os.getenv("APP_ENV", "production").lower()
        self.is_dev = self.env in {"dev", "development", "local"}
        self.app_name = os.getenv("APP_NAME", "PulseHR")

        # Cookies: always Secure in production (Render serves HTTPS).
        self.cookie_secure = _bool("COOKIE_SECURE", not self.is_dev)
        self.session_hours = int(os.getenv("SESSION_HOURS", "12"))
        self.session_idle_minutes = int(os.getenv("SESSION_IDLE_MINUTES", "120"))

        # HR self-signup is protected by a code you choose and set on Render.
        self.hr_signup_code = os.getenv("HR_SIGNUP_CODE", "")

        # Evidence uploads are stored in the database (Render disks are ephemeral).
        # TiDB's default row limit is 6 MB, so keep files comfortably below that.
        self.max_upload_mb = float(os.getenv("MAX_UPLOAD_MB", "4"))

        self.database_url = self._database_url()
        self.db_ssl_ca = os.getenv("TIDB_CA_PATH") or self._default_ca()

    @staticmethod
    def _default_ca() -> str | None:
        for candidate in (
            "/etc/ssl/certs/ca-certificates.crt",  # Debian/Ubuntu (Render)
            "/etc/pki/tls/certs/ca-bundle.crt",  # RHEL/Fedora
            "/etc/ssl/cert.pem",  # macOS / Alpine
        ):
            if os.path.exists(candidate):
                return candidate
        try:
            import certifi

            return certifi.where()
        except Exception:  # pragma: no cover
            return None

    def _database_url(self) -> str:
        url = os.getenv("DATABASE_URL")
        if url:
            if url.startswith("mysql://"):
                url = "mysql+pymysql://" + url[len("mysql://"):]
            return url
        host = os.getenv("TIDB_HOST")
        if host:
            user = quote_plus(os.getenv("TIDB_USER", "root"))
            password = quote_plus(os.getenv("TIDB_PASSWORD", ""))
            port = os.getenv("TIDB_PORT", "4000")
            name = os.getenv("TIDB_DB_NAME", "hrms")
            return f"mysql+pymysql://{user}:{password}@{host}:{port}/{name}?charset=utf8mb4"
        # Local development fallback only.
        return "sqlite:///./hrms_dev.db"

    @property
    def uses_mysql(self) -> bool:
        return self.database_url.startswith("mysql")


@lru_cache
def get_settings() -> Settings:
    return Settings()
