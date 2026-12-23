import logging
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit


def flag(name, default):
    value = os.environ.get(name, "1" if default else "0")
    if value not in ("0", "1"):
        raise RuntimeError(f"{name} must be 0 or 1")
    return value == "1"


class Deployment:
    def __init__(self):
        environment = os.environ.get("LIFEGRAPH_ENV", "local")
        if environment not in ("local", "production"):
            raise RuntimeError("LIFEGRAPH_ENV must be local or production")
        self.production = environment == "production"
        self.database_url = os.environ.get("LIFEGRAPH_DATABASE_URL") or os.environ.get("DATABASE_URL")
        self.backend = os.environ.get("LIFEGRAPH_DB_BACKEND", "postgresql" if self.database_url else "sqlite")
        if self.backend not in ("sqlite", "postgresql"):
            raise RuntimeError("LIFEGRAPH_DB_BACKEND must be sqlite or postgresql")
        if self.backend == "postgresql" and not self.database_url:
            raise RuntimeError("PostgreSQL requires LIFEGRAPH_DATABASE_URL or DATABASE_URL")
        if self.backend == "sqlite" and self.database_url:
            raise RuntimeError("Remove the database URL to use SQLite")
        if self.database_url and not self.database_url.startswith(("postgresql://", "postgres://")):
            raise RuntimeError("The database URL must use the PostgreSQL scheme")
        self.origins = {item.strip() for item in os.environ.get("LIFEGRAPH_ALLOWED_ORIGINS", "").split(",") if item.strip()}
        self.hosts = set()
        for origin in self.origins:
            parsed = urlsplit(origin)
            if (parsed.scheme != "https" or not parsed.hostname or parsed.username or
                    origin != f"https://{parsed.netloc}" or "*" in parsed.netloc):
                raise RuntimeError("LIFEGRAPH_ALLOWED_ORIGINS must contain exact HTTPS origins")
            self.hosts.add(parsed.netloc.lower())
        configured_hosts = os.environ.get("LIFEGRAPH_TRUSTED_HOSTS", "")
        if configured_hosts:
            self.hosts.update(host.strip().lower() for host in configured_hosts.split(",") if host.strip())
        if self.production and (not self.origins or not Path(os.environ.get("LIFEGRAPH_DATA", "")).is_absolute()):
            raise RuntimeError("Production requires an absolute LIFEGRAPH_DATA path and exact HTTPS origins")
        try:
            self.upload_mib = int(os.environ.get("LIFEGRAPH_UPLOAD_MIB", "10"))
        except ValueError:
            raise RuntimeError("LIFEGRAPH_UPLOAD_MIB must be an integer between 1 and 10") from None
        if not 1 <= self.upload_mib <= 10:
            raise RuntimeError("LIFEGRAPH_UPLOAD_MIB must be an integer between 1 and 10")
        self.scheduler = flag("LIFEGRAPH_SCHEDULER", True)
        self.require_ocr = flag("LIFEGRAPH_REQUIRE_OCR", self.production)
        self.log_level = os.environ.get("LIFEGRAPH_LOG_LEVEL", "INFO").upper()
        if self.log_level not in ("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"):
            raise RuntimeError("Invalid LIFEGRAPH_LOG_LEVEL")


@contextmanager
def scheduler_lease(directory):
    """One scheduler on a single host using a shared local SQLite volume."""
    with_lock = sqlite3.connect(directory / "scheduler-lease.sqlite3", timeout=0)
    try:
        try:
            with_lock.execute("BEGIN EXCLUSIVE")
            # Access a page so the lock is taken even on a newly created file.
            with_lock.execute("PRAGMA user_version").fetchone()
        except sqlite3.OperationalError as error:
            if error.sqlite_errorcode not in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
                raise
            yield False
        else:
            yield True
    finally:
        with_lock.close()


def configure_logging(level):
    logger = logging.getLogger("lifegraph")
    logger.setLevel(level)
    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
        logger.addHandler(handler)
    logger.propagate = False
