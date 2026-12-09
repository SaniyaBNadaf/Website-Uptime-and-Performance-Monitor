from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import socket
import ssl
import threading
import time
from typing import Any, Dict, Optional, Set, Tuple
from urllib.parse import urlparse

import requests

from config import Config
from database import Database, utc_now_iso


def validate_url(url: str) -> str:
    """Validate and normalize an HTTP/HTTPS URL."""
    cleaned = (url or "").strip()
    if not cleaned:
        raise ValueError("URL is required.")
    if not cleaned.startswith(("http://", "https://")):
        cleaned = f"https://{cleaned}"
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Please enter a valid HTTP or HTTPS URL.")
    return cleaned


def _parse_iso(ts: Optional[str]) -> Optional[datetime]:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


def _extract_ssl_info(hostname: str, port: int, timeout: float) -> Tuple[Optional[float], Optional[str], Optional[int], Optional[str]]:
    """Measure TLS handshake duration and inspect the peer certificate."""
    context = ssl.create_default_context()
    tls_start = time.perf_counter()
    with socket.create_connection((hostname, port), timeout=timeout) as raw_sock:
        with context.wrap_socket(raw_sock, server_hostname=hostname) as tls_sock:
            tls_ms = round((time.perf_counter() - tls_start) * 1000.0, 2)
            cert = tls_sock.getpeercert()

    expires_at_iso: Optional[str] = None
    days_remaining: Optional[int] = None
    issuer_name = ""

    if cert:
        not_after = cert.get("notAfter")
        if not_after:
            # Standard OpenSSL format: 'May 12 23:59:59 2027 GMT'
            try:
                exp_dt = datetime.strptime(not_after, "%b %d %H:%M:%S %Y %Z").replace(
                    tzinfo=timezone.utc
                )
                expires_at_iso = exp_dt.isoformat()
                days_remaining = (exp_dt - datetime.now(timezone.utc)).days
            except ValueError:
                pass

        issuer_parts = []
        for rdn in cert.get("issuer", ()):
            for key, val in rdn:
                if key in ("organizationName", "commonName"):
                    issuer_parts.append(val)
        issuer_name = " / ".join(dict.fromkeys(issuer_parts))

    return tls_ms, expires_at_iso, days_remaining, issuer_name


def probe_url(monitor: Dict[str, Any]) -> Dict[str, Any]:
    """Execute a single HTTP/HTTPS uptime and performance probe for a monitor."""
    checked_at = utc_now_iso()
    url = monitor["url"]
    method = (monitor.get("method") or "GET").upper()
    timeout = float(monitor.get("timeout_seconds") or Config.DEFAULT_TIMEOUT_SECONDS)
    expected_status = int(monitor.get("expected_status") or 200)
    keyword = (monitor.get("keyword") or "").strip()
    degraded_ms = int(monitor.get("degraded_threshold_ms") or Config.DEFAULT_DEGRADED_MS)

    parsed = urlparse(url)
    hostname = parsed.hostname or ""
    port = parsed.port or (443 if parsed.scheme == "https" else 80)

    dns_time_ms: Optional[float] = None
    connect_time_ms: Optional[float] = None
    tls_time_ms: Optional[float] = None
    ttfb_ms: Optional[float] = None
    response_time_ms: Optional[float] = None
    status_code: Optional[int] = None
    content_size_bytes = 0
    redirect_count = 0
    keyword_matched: Optional[int] = None
    ssl_expires_at: Optional[str] = None
    ssl_days_remaining: Optional[int] = None
    ssl_issuer: Optional[str] = None
    error_message = ""

    # 1. DNS timing
    try:
        dns_start = time.perf_counter()
        addr_info = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
        dns_time_ms = round((time.perf_counter() - dns_start) * 1000.0, 2)
    except socket.gaierror as exc:
        return {
            "monitor_id": monitor["id"],
            "checked_at": checked_at,
            "status": "down",
            "status_code": None,
            "response_time_ms": round((time.perf_counter() - dns_start) * 1000.0, 2),
            "dns_time_ms": None,
            "connect_time_ms": None,
            "tls_time_ms": None,
            "ttfb_ms": None,
            "content_size_bytes": 0,
            "redirect_count": 0,
            "keyword_matched": None,
            "error_message": f"DNS resolution failed: {exc}",
            "ssl_expires_at": None,
            "ssl_days_remaining": None,
            "ssl_issuer": None,
        }

    # 2. TCP connect timing
    if addr_info:
        tcp_start = time.perf_counter()
        try:
            with socket.create_connection((hostname, port), timeout=min(timeout, 5.0)):
                connect_time_ms = round((time.perf_counter() - tcp_start) * 1000.0, 2)
        except OSError:
            # Let the HTTP request below produce the authoritative error if TCP fails
            pass

    # 3. Optional TLS inspection for HTTPS
    if parsed.scheme == "https":
        try:
            tls_time_ms, ssl_expires_at, ssl_days_remaining, ssl_issuer = _extract_ssl_info(
                hostname, port, min(timeout, 5.0)
            )
        except ssl.SSLError as exc:
            error_message = f"SSL certificate error: {exc}"
        except OSError:
            pass

    # 4. HTTP request timing
    req_start = time.perf_counter()
    try:
        resp = requests.request(
            method=method,
            url=url,
            timeout=timeout,
            headers={"User-Agent": Config.USER_AGENT},
            allow_redirects=True,
        )
        total_ms = round((time.perf_counter() - req_start) * 1000.0, 2)
        response_time_ms = total_ms
        ttfb_ms = round(resp.elapsed.total_seconds() * 1000.0, 2)
        status_code = resp.status_code
        content_size_bytes = len(resp.content or b"")
        redirect_count = len(resp.history)

        if status_code != expected_status:
            status = "down"
            error_message = f"Expected HTTP {expected_status}, got {status_code}"
        elif keyword:
            matched = keyword.lower() in (resp.text or "").lower()
            keyword_matched = 1 if matched else 0
            if not matched:
                status = "down"
                error_message = f"Keyword '{keyword}' not found in response body"
            elif total_ms > degraded_ms:
                status = "degraded"
                error_message = f"Slow response ({total_ms:.0f} ms > {degraded_ms} ms threshold)"
            else:
                status = "up"
        elif total_ms > degraded_ms:
            status = "degraded"
            error_message = f"Slow response ({total_ms:.0f} ms > {degraded_ms} ms threshold)"
        else:
            status = "up"

    except requests.exceptions.Timeout:
        response_time_ms = round((time.perf_counter() - req_start) * 1000.0, 2)
        status = "down"
        error_message = f"Request timed out after {timeout:.0f}s"
    except requests.exceptions.SSLError as exc:
        response_time_ms = round((time.perf_counter() - req_start) * 1000.0, 2)
        status = "down"
        error_message = f"SSL handshake failed: {exc}"
    except requests.exceptions.ConnectionError as exc:
        response_time_ms = round((time.perf_counter() - req_start) * 1000.0, 2)
        status = "down"
        error_message = f"Connection error: {exc}"
    except requests.exceptions.RequestException as exc:
        response_time_ms = round((time.perf_counter() - req_start) * 1000.0, 2)
        status = "down"
        error_message = f"Request failed: {exc}"

    return {
        "monitor_id": monitor["id"],
        "checked_at": checked_at,
        "status": status,
        "status_code": status_code,
        "response_time_ms": response_time_ms,
        "dns_time_ms": dns_time_ms,
        "connect_time_ms": connect_time_ms,
        "tls_time_ms": tls_time_ms,
        "ttfb_ms": ttfb_ms,
        "content_size_bytes": content_size_bytes,
        "redirect_count": redirect_count,
        "keyword_matched": keyword_matched,
        "error_message": error_message,
        "ssl_expires_at": ssl_expires_at,
        "ssl_days_remaining": ssl_days_remaining,
        "ssl_issuer": ssl_issuer,
    }


class MonitorEngine:
    """Runs on-demand and scheduled checks, manages incidents, and dispatches alerts."""

    def __init__(self, db: Database) -> None:
        self.db = db
        self._stop_event = threading.Event()
        self._scheduler_thread: Optional[threading.Thread] = None
        self._executor = ThreadPoolExecutor(max_workers=Config.MAX_WORKERS)
        self._in_flight_lock = threading.Lock()
        self._in_flight: Set[int] = set()

    def start(self) -> None:
        if self._scheduler_thread and self._scheduler_thread.is_alive():
            return
        self._stop_event.clear()
        self._scheduler_thread = threading.Thread(
            target=self._scheduler_loop,
            name="uptime-monitor-scheduler",
            daemon=True,
        )
        self._scheduler_thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._scheduler_thread and self._scheduler_thread.is_alive():
            self._scheduler_thread.join(timeout=3.0)
        self._executor.shutdown(wait=False)

    def _scheduler_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                now = datetime.now(timezone.utc)
                monitors = self.db.list_monitors(active_only=True)
                for monitor in monitors:
                    if self._is_due(monitor, now):
                        self._submit_check(monitor["id"])
            except Exception:
                # Keep background loop resilient even if a transient error occurs
                pass
            self._stop_event.wait(Config.SCHEDULER_TICK_SECONDS)

    def _is_due(self, monitor: Dict[str, Any], now: datetime) -> bool:
        with self._in_flight_lock:
            if monitor["id"] in self._in_flight:
                return False
        last_dt = _parse_iso(monitor.get("last_checked_at"))
        if last_dt is None:
            return True
        elapsed = (now - last_dt).total_seconds()
        return elapsed >= max(5, int(monitor.get("interval_seconds") or 60))

    def _submit_check(self, monitor_id: int) -> None:
        with self._in_flight_lock:
            if monitor_id in self._in_flight:
                return
            self._in_flight.add(monitor_id)
        self._executor.submit(self._run_scheduled_check, monitor_id)

    def _run_scheduled_check(self, monitor_id: int) -> None:
        try:
            self.run_check(monitor_id)
        finally:
            with self._in_flight_lock:
                self._in_flight.discard(monitor_id)

    def run_check(self, monitor_id: int) -> Optional[Dict[str, Any]]:
        monitor = self.db.get_monitor(monitor_id)
        if not monitor:
            return None

        result = probe_url(monitor)
        self.db.record_check_result(result)
        self.db.update_monitor_check_state(
            monitor_id,
            status=result["status"],
            checked_at=result["checked_at"],
            response_time_ms=result["response_time_ms"],
            status_code=result["status_code"],
            error_message=result["error_message"],
            ssl_expires_at=result.get("ssl_expires_at"),
            ssl_days_remaining=result.get("ssl_days_remaining"),
            ssl_issuer=result.get("ssl_issuer"),
        )
        self._handle_incidents_and_alerts(monitor, result)
        return result

    def _handle_incidents_and_alerts(
        self, monitor: Dict[str, Any], result: Dict[str, Any]
    ) -> None:
        monitor_id = monitor["id"]
        new_status = result["status"]
        open_incident = self.db.get_open_incident(monitor_id)

        if new_status in ("down", "degraded"):
            severity = "critical" if new_status == "down" else "warning"
            cause = result["error_message"] or f"Monitor is {new_status}"
            if open_incident is None:
                incident_id = self.db.open_incident(
                    monitor_id,
                    started_at=result["checked_at"],
                    cause=cause,
                    severity=severity,
                )
                self._dispatch_alert(
                    monitor,
                    incident_id=incident_id,
                    event_type=new_status,
                    message=f"[{new_status.upper()}] {monitor['name']} ({monitor['url']}): {cause}",
                )
        elif new_status == "up" and open_incident is not None:
            started_dt = _parse_iso(open_incident["started_at"])
            resolved_dt = _parse_iso(result["checked_at"]) or datetime.now(timezone.utc)
            duration_s = (
                (resolved_dt - started_dt).total_seconds() if started_dt else 0.0
            )
            self.db.resolve_incident(
                open_incident["id"],
                resolved_at=result["checked_at"],
                duration_seconds=duration_s,
            )
            self._dispatch_alert(
                monitor,
                incident_id=open_incident["id"],
                event_type="recovered",
                message=(
                    f"[RECOVERED] {monitor['name']} ({monitor['url']}) is back UP "
                    f"after {round(duration_s)}s (HTTP {result.get('status_code')}, "
                    f"{result.get('response_time_ms')} ms)."
                ),
            )

        ssl_days = result.get("ssl_days_remaining")
        if ssl_days is not None and ssl_days <= Config.SSL_WARNING_DAYS:
            recent_alerts = self.db.list_alerts(monitor_id=monitor_id, limit=5)
            already_warned = any(a["event_type"] == "ssl_expiring" for a in recent_alerts)
            if not already_warned:
                self._dispatch_alert(
                    monitor,
                    incident_id=None,
                    event_type="ssl_expiring",
                    message=(
                        f"[SSL WARNING] {monitor['name']} certificate expires in "
                        f"{ssl_days} days ({result.get('ssl_expires_at')})."
                    ),
                )

    def _dispatch_alert(
        self,
        monitor: Dict[str, Any],
        *,
        incident_id: Optional[int],
        event_type: str,
        message: str,
    ) -> None:
        webhook_url = (monitor.get("webhook_url") or "").strip()
        if webhook_url:
            delivered = False
            detail = ""
            try:
                resp = requests.post(
                    webhook_url,
                    json={
                        "event": event_type,
                        "monitor_id": monitor["id"],
                        "monitor_name": monitor["name"],
                        "url": monitor["url"],
                        "message": message,
                        "timestamp": utc_now_iso(),
                    },
                    timeout=5.0,
                )
                delivered = 200 <= resp.status_code < 300
                detail = f"HTTP {resp.status_code}"
            except requests.RequestException as exc:
                detail = str(exc)

            self.db.record_alert(
                monitor["id"],
                incident_id=incident_id,
                channel="webhook",
                event_type=event_type,
                message=message,
                delivered=delivered,
                delivery_detail=detail,
            )
        else:
            self.db.record_alert(
                monitor["id"],
                incident_id=incident_id,
                channel="system",
                event_type=event_type,
                message=message,
                delivered=True,
                delivery_detail="Recorded in local alert log",
            )
