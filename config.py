import os

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")


class Config:
    """Application configuration loaded from environment variables with safe defaults."""

    DB_PATH = os.environ.get("MONITOR_DB_PATH", os.path.join(DATA_DIR, "uptime_monitor.db"))
    HOST = os.environ.get("MONITOR_HOST", "127.0.0.1")
    PORT = int(os.environ.get("MONITOR_PORT", "5000"))
    DEBUG = os.environ.get("MONITOR_DEBUG", "false").lower() == "true"

    DEFAULT_INTERVAL_SECONDS = int(os.environ.get("MONITOR_DEFAULT_INTERVAL", "60"))
    DEFAULT_TIMEOUT_SECONDS = int(os.environ.get("MONITOR_DEFAULT_TIMEOUT", "10"))
    DEFAULT_DEGRADED_MS = int(os.environ.get("MONITOR_DEFAULT_DEGRADED_MS", "1500"))
    SSL_WARNING_DAYS = int(os.environ.get("MONITOR_SSL_WARNING_DAYS", "14"))

    MAX_WORKERS = int(os.environ.get("MONITOR_MAX_WORKERS", "8"))
    SCHEDULER_TICK_SECONDS = float(os.environ.get("MONITOR_SCHEDULER_TICK", "2.0"))
    USER_AGENT = "WebsiteUptimeMonitor/1.0 (+https://localhost)"
    START_SCHEDULER = os.environ.get("MONITOR_START_SCHEDULER", "true").lower() == "true"
