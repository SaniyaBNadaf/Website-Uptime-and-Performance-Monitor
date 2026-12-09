from contextlib import contextmanager
from datetime import datetime, timezone
import os
import sqlite3
import threading
from typing import Any, Dict, List, Optional


def utc_now_iso() -> str:
    """Return the current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


class Database:
    """Thread-safe SQLite persistence layer for monitors, checks, incidents, and alerts."""

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        db_dir = os.path.dirname(os.path.abspath(db_path))
        if db_dir:
            os.makedirs(db_dir, exist_ok=True)
        self._write_lock = threading.Lock()
        self.init_schema()

    @contextmanager
    def connect(self):
        conn = sqlite3.connect(self.db_path, timeout=30.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_schema(self) -> None:
        with self._write_lock, self.connect() as conn:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS monitors (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    url TEXT NOT NULL,
                    method TEXT NOT NULL DEFAULT 'GET',
                    interval_seconds INTEGER NOT NULL DEFAULT 60,
                    timeout_seconds INTEGER NOT NULL DEFAULT 10,
                    expected_status INTEGER NOT NULL DEFAULT 200,
                    keyword TEXT NOT NULL DEFAULT '',
                    degraded_threshold_ms INTEGER NOT NULL DEFAULT 1500,
                    webhook_url TEXT NOT NULL DEFAULT '',
                    is_active INTEGER NOT NULL DEFAULT 1,
                    status TEXT NOT NULL DEFAULT 'pending',
                    last_checked_at TEXT,
                    last_response_time_ms REAL,
                    last_status_code INTEGER,
                    last_error TEXT NOT NULL DEFAULT '',
                    ssl_expires_at TEXT,
                    ssl_days_remaining INTEGER,
                    ssl_issuer TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS check_results (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    monitor_id INTEGER NOT NULL,
                    checked_at TEXT NOT NULL,
                    status TEXT NOT NULL,
                    status_code INTEGER,
                    response_time_ms REAL,
                    dns_time_ms REAL,
                    connect_time_ms REAL,
                    tls_time_ms REAL,
                    ttfb_ms REAL,
                    content_size_bytes INTEGER NOT NULL DEFAULT 0,
                    redirect_count INTEGER NOT NULL DEFAULT 0,
                    keyword_matched INTEGER,
                    error_message TEXT NOT NULL DEFAULT '',
                    FOREIGN KEY (monitor_id) REFERENCES monitors(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS incidents (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    monitor_id INTEGER NOT NULL,
                    started_at TEXT NOT NULL,
                    resolved_at TEXT,
                    duration_seconds REAL,
                    status TEXT NOT NULL DEFAULT 'open',
                    cause TEXT NOT NULL DEFAULT '',
                    severity TEXT NOT NULL DEFAULT 'critical',
                    FOREIGN KEY (monitor_id) REFERENCES monitors(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS alert_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    monitor_id INTEGER NOT NULL,
                    incident_id INTEGER,
                    created_at TEXT NOT NULL,
                    channel TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    message TEXT NOT NULL,
                    delivered INTEGER NOT NULL DEFAULT 0,
                    delivery_detail TEXT NOT NULL DEFAULT '',
                    FOREIGN KEY (monitor_id) REFERENCES monitors(id) ON DELETE CASCADE,
                    FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE SET NULL
                );

                CREATE INDEX IF NOT EXISTS idx_checks_monitor_time
                    ON check_results(monitor_id, checked_at DESC);

                CREATE INDEX IF NOT EXISTS idx_incidents_monitor_time
                    ON incidents(monitor_id, started_at DESC);

                CREATE INDEX IF NOT EXISTS idx_alerts_monitor_time
                    ON alert_logs(monitor_id, created_at DESC);
                """
            )

    @staticmethod
    def _row_to_dict(row: Optional[sqlite3.Row]) -> Optional[Dict[str, Any]]:
        return dict(row) if row is not None else None

    # ---- Monitors ----

    def create_monitor(self, data: Dict[str, Any]) -> Dict[str, Any]:
        now = utc_now_iso()
        is_active = 1 if data.get("is_active", True) else 0
        status = "pending" if is_active else "paused"
        with self._write_lock, self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO monitors (
                    name, url, method, interval_seconds, timeout_seconds,
                    expected_status, keyword, degraded_threshold_ms, webhook_url,
                    is_active, status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    data["name"].strip(),
                    data["url"].strip(),
                    data.get("method", "GET").upper(),
                    int(data.get("interval_seconds", 60)),
                    int(data.get("timeout_seconds", 10)),
                    int(data.get("expected_status", 200)),
                    (data.get("keyword") or "").strip(),
                    int(data.get("degraded_threshold_ms", 1500)),
                    (data.get("webhook_url") or "").strip(),
                    is_active,
                    status,
                    now,
                    now,
                ),
            )
            monitor_id = cur.lastrowid
        return self.get_monitor(monitor_id)  # type: ignore[return-value]

    def get_monitor(self, monitor_id: int) -> Optional[Dict[str, Any]]:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM monitors WHERE id = ?", (monitor_id,)
            ).fetchone()
        return self._row_to_dict(row)

    def list_monitors(self, active_only: bool = False) -> List[Dict[str, Any]]:
        query = "SELECT * FROM monitors"
        if active_only:
            query += " WHERE is_active = 1"
        query += " ORDER BY id DESC"
        with self.connect() as conn:
            rows = conn.execute(query).fetchall()
        return [dict(r) for r in rows]

    def update_monitor(self, monitor_id: int, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        existing = self.get_monitor(monitor_id)
        if not existing:
            return None

        fields = []
        values: List[Any] = []
        updatable = {
            "name": lambda v: str(v).strip(),
            "url": lambda v: str(v).strip(),
            "method": lambda v: str(v).upper(),
            "interval_seconds": int,
            "timeout_seconds": int,
            "expected_status": int,
            "keyword": lambda v: (v or "").strip(),
            "degraded_threshold_ms": int,
            "webhook_url": lambda v: (v or "").strip(),
            "is_active": lambda v: 1 if v else 0,
        }
        for key, cast in updatable.items():
            if key in data and data[key] is not None:
                fields.append(f"{key} = ?")
                values.append(cast(data[key]))

        if "is_active" in data:
            new_active = 1 if data["is_active"] else 0
            if new_active == 0:
                fields.append("status = ?")
                values.append("paused")
            elif existing["status"] == "paused":
                fields.append("status = ?")
                values.append("pending")

        if not fields:
            return existing

        fields.append("updated_at = ?")
        values.append(utc_now_iso())
        values.append(monitor_id)

        with self._write_lock, self.connect() as conn:
            conn.execute(
                f"UPDATE monitors SET {', '.join(fields)} WHERE id = ?",
                values,
            )
        return self.get_monitor(monitor_id)

    def delete_monitor(self, monitor_id: int) -> bool:
        with self._write_lock, self.connect() as conn:
            cur = conn.execute("DELETE FROM monitors WHERE id = ?", (monitor_id,))
            return cur.rowcount > 0

    def update_monitor_check_state(
        self,
        monitor_id: int,
        *,
        status: str,
        checked_at: str,
        response_time_ms: Optional[float],
        status_code: Optional[int],
        error_message: str,
        ssl_expires_at: Optional[str] = None,
        ssl_days_remaining: Optional[int] = None,
        ssl_issuer: Optional[str] = None,
    ) -> None:
        with self._write_lock, self.connect() as conn:
            conn.execute(
                """
                UPDATE monitors
                SET status = ?,
                    last_checked_at = ?,
                    last_response_time_ms = ?,
                    last_status_code = ?,
                    last_error = ?,
                    ssl_expires_at = COALESCE(?, ssl_expires_at),
                    ssl_days_remaining = COALESCE(?, ssl_days_remaining),
                    ssl_issuer = COALESCE(?, ssl_issuer),
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    status,
                    checked_at,
                    response_time_ms,
                    status_code,
                    error_message,
                    ssl_expires_at,
                    ssl_days_remaining,
                    ssl_issuer,
                    utc_now_iso(),
                    monitor_id,
                ),
            )

    # ---- Check Results ----

    def record_check_result(self, result: Dict[str, Any]) -> int:
        with self._write_lock, self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO check_results (
                    monitor_id, checked_at, status, status_code,
                    response_time_ms, dns_time_ms, connect_time_ms, tls_time_ms,
                    ttfb_ms, content_size_bytes, redirect_count, keyword_matched,
                    error_message
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    result["monitor_id"],
                    result["checked_at"],
                    result["status"],
                    result.get("status_code"),
                    result.get("response_time_ms"),
                    result.get("dns_time_ms"),
                    result.get("connect_time_ms"),
                    result.get("tls_time_ms"),
                    result.get("ttfb_ms"),
                    int(result.get("content_size_bytes") or 0),
                    int(result.get("redirect_count") or 0),
                    result.get("keyword_matched"),
                    result.get("error_message") or "",
                ),
            )
            return int(cur.lastrowid)

    def get_check_results(
        self,
        monitor_id: int,
        limit: int = 100,
        since_iso: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        query = "SELECT * FROM check_results WHERE monitor_id = ?"
        params: List[Any] = [monitor_id]
        if since_iso:
            query += " AND checked_at >= ?"
            params.append(since_iso)
        query += " ORDER BY checked_at DESC, id DESC LIMIT ?"
        params.append(limit)
        with self.connect() as conn:
            rows = conn.execute(query, params).fetchall()
        return [dict(r) for r in rows]

    def get_recent_statuses_for_all(self, per_monitor: int = 30) -> Dict[int, List[Dict[str, Any]]]:
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT monitor_id, status, response_time_ms, checked_at
                FROM (
                    SELECT monitor_id, status, response_time_ms, checked_at, id,
                           ROW_NUMBER() OVER (PARTITION BY monitor_id ORDER BY checked_at DESC, id DESC) AS rn
                    FROM check_results
                )
                WHERE rn <= ?
                ORDER BY monitor_id, checked_at ASC, id ASC
                """,
                (per_monitor,),
            ).fetchall()

        grouped: Dict[int, List[Dict[str, Any]]] = {}
        for row in rows:
            item = dict(row)
            grouped.setdefault(item["monitor_id"], []).append(item)
        return grouped

    # ---- Incidents ----

    def get_open_incident(self, monitor_id: int) -> Optional[Dict[str, Any]]:
        with self.connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM incidents
                WHERE monitor_id = ? AND status = 'open'
                ORDER BY started_at DESC, id DESC
                LIMIT 1
                """,
                (monitor_id,),
            ).fetchone()
        return self._row_to_dict(row)

    def open_incident(
        self,
        monitor_id: int,
        started_at: str,
        cause: str,
        severity: str = "critical",
    ) -> int:
        with self._write_lock, self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO incidents (monitor_id, started_at, status, cause, severity)
                VALUES (?, ?, 'open', ?, ?)
                """,
                (monitor_id, started_at, cause, severity),
            )
            return int(cur.lastrowid)

    def resolve_incident(
        self, incident_id: int, resolved_at: str, duration_seconds: float
    ) -> None:
        with self._write_lock, self.connect() as conn:
            conn.execute(
                """
                UPDATE incidents
                SET resolved_at = ?, duration_seconds = ?, status = 'resolved'
                WHERE id = ?
                """,
                (resolved_at, round(max(0.0, duration_seconds), 2), incident_id),
            )

    def list_incidents(
        self, monitor_id: Optional[int] = None, limit: int = 100
    ) -> List[Dict[str, Any]]:
        query = """
            SELECT i.*, m.name AS monitor_name, m.url AS monitor_url
            FROM incidents i
            JOIN monitors m ON m.id = i.monitor_id
        """
        params: List[Any] = []
        if monitor_id is not None:
            query += " WHERE i.monitor_id = ?"
            params.append(monitor_id)
        query += " ORDER BY i.started_at DESC, i.id DESC LIMIT ?"
        params.append(limit)
        with self.connect() as conn:
            rows = conn.execute(query, params).fetchall()
        return [dict(r) for r in rows]

    # ---- Alert Logs ----

    def record_alert(
        self,
        monitor_id: int,
        *,
        incident_id: Optional[int],
        channel: str,
        event_type: str,
        message: str,
        delivered: bool,
        delivery_detail: str = "",
    ) -> int:
        with self._write_lock, self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO alert_logs (
                    monitor_id, incident_id, created_at, channel,
                    event_type, message, delivered, delivery_detail
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    monitor_id,
                    incident_id,
                    utc_now_iso(),
                    channel,
                    event_type,
                    message,
                    1 if delivered else 0,
                    delivery_detail,
                ),
            )
            return int(cur.lastrowid)

    def list_alerts(
        self, monitor_id: Optional[int] = None, limit: int = 100
    ) -> List[Dict[str, Any]]:
        query = """
            SELECT a.*, m.name AS monitor_name, m.url AS monitor_url
            FROM alert_logs a
            JOIN monitors m ON m.id = a.monitor_id
        """
        params: List[Any] = []
        if monitor_id is not None:
            query += " WHERE a.monitor_id = ?"
            params.append(monitor_id)
        query += " ORDER BY a.created_at DESC, a.id DESC LIMIT ?"
        params.append(limit)
        with self.connect() as conn:
            rows = conn.execute(query, params).fetchall()
        return [dict(r) for r in rows]

    def clear_old_checks(self, keep_per_monitor: int = 5000) -> int:
        with self._write_lock, self.connect() as conn:
            cur = conn.execute(
                """
                DELETE FROM check_results
                WHERE id IN (
                    SELECT id FROM (
                        SELECT id,
                               ROW_NUMBER() OVER (PARTITION BY monitor_id ORDER BY checked_at DESC, id DESC) AS rn
                        FROM check_results
                    )
                    WHERE rn > ?
                )
                """,
                (keep_per_monitor,),
            )
            return cur.rowcount
