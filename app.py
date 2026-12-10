from datetime import datetime, timedelta, timezone
import atexit
from typing import Any, Dict, Optional

from flask import Flask, Response, jsonify, render_template, request

from analytics import (
    build_plotly_report_charts,
    compute_global_overview,
    compute_monitor_health_and_diagnosis,
    compute_monitor_metrics,
    export_checks_csv,
)
from config import Config
from database import Database
from monitor_engine import MonitorEngine, validate_url

ALLOWED_METHODS = {"GET", "HEAD", "POST"}


def _parse_monitor_payload(payload: Dict[str, Any], partial: bool = False) -> Dict[str, Any]:
    cleaned: Dict[str, Any] = {}

    if not partial or "name" in payload:
        name = str(payload.get("name") or "").strip()
        if not name:
            raise ValueError("Monitor name is required.")
        cleaned["name"] = name[:120]

    if not partial or "url" in payload:
        cleaned["url"] = validate_url(str(payload.get("url") or ""))

    if "method" in payload or not partial:
        method = str(payload.get("method") or "GET").upper().strip()
        if method not in ALLOWED_METHODS:
            raise ValueError(f"HTTP method must be one of: {', '.join(sorted(ALLOWED_METHODS))}.")
        cleaned["method"] = method

    if "interval_seconds" in payload or not partial:
        interval = int(payload.get("interval_seconds", Config.DEFAULT_INTERVAL_SECONDS))
        if interval < 5 or interval > 86400:
            raise ValueError("Check interval must be between 5 and 86400 seconds.")
        cleaned["interval_seconds"] = interval

    if "timeout_seconds" in payload or not partial:
        timeout = int(payload.get("timeout_seconds", Config.DEFAULT_TIMEOUT_SECONDS))
        if timeout < 1 or timeout > 60:
            raise ValueError("Timeout must be between 1 and 60 seconds.")
        cleaned["timeout_seconds"] = timeout

    if "expected_status" in payload or not partial:
        expected_status = int(payload.get("expected_status", 200))
        if expected_status < 100 or expected_status > 599:
            raise ValueError("Expected HTTP status must be between 100 and 599.")
        cleaned["expected_status"] = expected_status

    if "degraded_threshold_ms" in payload or not partial:
        degraded_ms = int(payload.get("degraded_threshold_ms", Config.DEFAULT_DEGRADED_MS))
        if degraded_ms < 50 or degraded_ms > 60000:
            raise ValueError("Degraded latency threshold must be between 50 and 60000 ms.")
        cleaned["degraded_threshold_ms"] = degraded_ms

    if "keyword" in payload or not partial:
        cleaned["keyword"] = str(payload.get("keyword") or "").strip()[:200]

    if "webhook_url" in payload or not partial:
        webhook = str(payload.get("webhook_url") or "").strip()
        if webhook:
            webhook = validate_url(webhook)
        cleaned["webhook_url"] = webhook

    if "is_active" in payload:
        cleaned["is_active"] = bool(payload["is_active"])

    return cleaned


def _since_iso(hours: int) -> str:
    return (datetime.now(timezone.utc) - timedelta(hours=hours)).replace(microsecond=0).isoformat()


def create_app(
    db_path: Optional[str] = None,
    start_scheduler: Optional[bool] = None,
) -> Flask:
    app = Flask(__name__)
    db = Database(db_path or Config.DB_PATH)
    engine = MonitorEngine(db)

    should_start = Config.START_SCHEDULER if start_scheduler is None else start_scheduler
    if should_start:
        engine.start()
        atexit.register(engine.stop)

    app.extensions["db"] = db
    app.extensions["engine"] = engine

    @app.route("/")
    def index():
        return render_template("index.html")

    @app.route("/monitors/<int:monitor_id>/report")
    def monitor_report(monitor_id: int):
        monitor = db.get_monitor(monitor_id)
        if not monitor:
            return render_template("report.html", monitor=None), 404
        hours = request.args.get("hours", default=24, type=int)
        hours = max(1, min(hours, 720))
        checks = db.get_check_results(monitor_id, limit=1000, since_iso=_since_iso(hours))
        incidents = db.list_incidents(monitor_id=monitor_id, limit=100)
        metrics = compute_monitor_metrics(
            checks, incidents, degraded_threshold_ms=monitor["degraded_threshold_ms"]
        )
        charts = build_plotly_report_charts(monitor, checks)
        return render_template(
            "report.html",
            monitor=monitor,
            metrics=metrics,
            incidents=incidents,
            checks=checks[:50],
            hours=hours,
            **charts,
        )

    @app.route("/api/health", methods=["GET"])
    def api_health():
        return jsonify({"status": "ok", "monitors": len(db.list_monitors())})

    @app.route("/api/overview", methods=["GET"])
    def api_overview():
        overview = compute_global_overview(db)
        monitors = db.list_monitors()
        recent_map = db.get_recent_statuses_for_all(per_monitor=30)
        since_24h = _since_iso(24)

        enriched = []
        for m in monitors:
            bars = recent_map.get(m["id"], [])
            checks_24h = db.get_check_results(m["id"], limit=500, since_iso=since_24h)
            diag = compute_monitor_health_and_diagnosis(m, checks_24h)
            item = dict(m)
            item["recent_bars"] = bars
            item["uptime_24h"] = diag["uptime_24h"]
            item["health_score"] = diag["health_score"]
            item["verdict_tag"] = diag["verdict_tag"]
            item["diagnosis"] = diag["diagnosis"]
            item["waterfall"] = diag["waterfall"]
            enriched.append(item)

        return jsonify({"overview": overview, "monitors": enriched})

    @app.route("/api/monitors", methods=["GET"])
    def api_list_monitors():
        monitors = db.list_monitors()
        recent_map = db.get_recent_statuses_for_all(per_monitor=30)
        for m in monitors:
            m["recent_bars"] = recent_map.get(m["id"], [])
        return jsonify({"monitors": monitors})

    @app.route("/api/monitors", methods=["POST"])
    def api_create_monitor():
        payload = request.get_json(silent=True) or {}
        try:
            data = _parse_monitor_payload(payload, partial=False)
        except (ValueError, TypeError) as exc:
            return jsonify({"error": str(exc)}), 400

        monitor = db.create_monitor(data)
        run_now = payload.get("run_initial_check", True)
        check_result = None
        if run_now and monitor["is_active"]:
            check_result = engine.run_check(monitor["id"])
            monitor = db.get_monitor(monitor["id"]) or monitor

        return jsonify({"monitor": monitor, "latest_check": check_result}), 201

    @app.route("/api/monitors/<int:monitor_id>", methods=["GET"])
    def api_get_monitor(monitor_id: int):
        monitor = db.get_monitor(monitor_id)
        if not monitor:
            return jsonify({"error": "Monitor not found."}), 404

        hours = request.args.get("hours", default=24, type=int)
        limit = request.args.get("limit", default=200, type=int)
        hours = max(1, min(hours, 720))
        limit = max(10, min(limit, 2000))

        checks = db.get_check_results(monitor_id, limit=limit, since_iso=_since_iso(hours))
        checks_24h = db.get_check_results(monitor_id, limit=500, since_iso=_since_iso(24))
        incidents = db.list_incidents(monitor_id=monitor_id, limit=50)
        alerts = db.list_alerts(monitor_id=monitor_id, limit=50)
        metrics = compute_monitor_metrics(
            checks, incidents, degraded_threshold_ms=monitor["degraded_threshold_ms"]
        )
        diag = compute_monitor_health_and_diagnosis(monitor, checks_24h)

        return jsonify(
            {
                "monitor": monitor,
                "metrics": metrics,
                "health": diag,
                "checks": checks,
                "incidents": incidents,
                "alerts": alerts,
            }
        )

    @app.route("/api/monitors/<int:monitor_id>", methods=["PUT", "PATCH"])
    def api_update_monitor(monitor_id: int):
        payload = request.get_json(silent=True) or {}
        try:
            data = _parse_monitor_payload(payload, partial=True)
        except (ValueError, TypeError) as exc:
            return jsonify({"error": str(exc)}), 400

        updated = db.update_monitor(monitor_id, data)
        if not updated:
            return jsonify({"error": "Monitor not found."}), 404
        return jsonify({"monitor": updated})

    @app.route("/api/monitors/<int:monitor_id>", methods=["DELETE"])
    def api_delete_monitor(monitor_id: int):
        deleted = db.delete_monitor(monitor_id)
        if not deleted:
            return jsonify({"error": "Monitor not found."}), 404
        return jsonify({"deleted": True, "id": monitor_id})

    @app.route("/api/monitors/<int:monitor_id>/check", methods=["POST"])
    def api_check_monitor_now(monitor_id: int):
        monitor = db.get_monitor(monitor_id)
        if not monitor:
            return jsonify({"error": "Monitor not found."}), 404
        result = engine.run_check(monitor_id)
        updated = db.get_monitor(monitor_id)
        return jsonify({"monitor": updated, "check": result})

    @app.route("/api/monitors/check-all", methods=["POST"])
    def api_check_all():
        monitors = db.list_monitors(active_only=True)
        results = []
        for m in monitors:
            res = engine.run_check(m["id"])
            if res:
                results.append(res)
        return jsonify({"checked_count": len(results), "results": results})

    @app.route("/api/monitors/<int:monitor_id>/export", methods=["GET"])
    def api_export_monitor_csv(monitor_id: int):
        monitor = db.get_monitor(monitor_id)
        if not monitor:
            return jsonify({"error": "Monitor not found."}), 404
        checks = db.get_check_results(monitor_id, limit=5000)
        csv_text = export_checks_csv(checks)
        safe_name = "".join(c if c.isalnum() or c in "-_" else "_" for c in monitor["name"])
        return Response(
            csv_text,
            mimetype="text/csv",
            headers={
                "Content-Disposition": f'attachment; filename="{safe_name}_checks.csv"'
            },
        )

    @app.route("/api/incidents", methods=["GET"])
    def api_list_incidents():
        limit = request.args.get("limit", default=100, type=int)
        return jsonify({"incidents": db.list_incidents(limit=min(500, max(1, limit)))})

    @app.route("/api/alerts", methods=["GET"])
    def api_list_alerts():
        limit = request.args.get("limit", default=100, type=int)
        return jsonify({"alerts": db.list_alerts(limit=min(500, max(1, limit)))})

    return app


if __name__ == "__main__":
    application = create_app()
    application.run(
        host=Config.HOST,
        port=Config.PORT,
        debug=Config.DEBUG,
        use_reloader=False,
    )
