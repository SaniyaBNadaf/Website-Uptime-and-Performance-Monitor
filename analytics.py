from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd
import plotly.graph_objects as go
import plotly.io as pio

from database import Database


def _since_iso(hours: Optional[int]) -> Optional[str]:
    if not hours:
        return None
    return (datetime.now(timezone.utc) - timedelta(hours=hours)).replace(microsecond=0).isoformat()


def compute_monitor_metrics(
    checks: List[Dict[str, Any]],
    incidents: List[Dict[str, Any]],
    degraded_threshold_ms: int = 1500,
) -> Dict[str, Any]:
    """Calculate uptime SLA, latency percentiles, timing breakdowns, and Apdex."""
    if not checks:
        return {
            "total_checks": 0,
            "up_checks": 0,
            "degraded_checks": 0,
            "down_checks": 0,
            "uptime_pct": None,
            "healthy_pct": None,
            "avg_ms": None,
            "min_ms": None,
            "max_ms": None,
            "p50_ms": None,
            "p95_ms": None,
            "p99_ms": None,
            "std_ms": None,
            "avg_dns_ms": None,
            "avg_connect_ms": None,
            "avg_tls_ms": None,
            "avg_ttfb_ms": None,
            "apdex_score": None,
            "incident_count": len(incidents),
            "open_incidents": sum(1 for i in incidents if i["status"] == "open"),
            "mttr_seconds": None,
            "total_downtime_seconds": 0.0,
        }

    df = pd.DataFrame(checks)
    total = int(len(df))
    up_count = int((df["status"] == "up").sum())
    degraded_count = int((df["status"] == "degraded").sum())
    down_count = int((df["status"] == "down").sum())

    uptime_pct = round(((up_count + degraded_count) / total) * 100.0, 2)
    healthy_pct = round((up_count / total) * 100.0, 2)

    latencies = pd.to_numeric(df["response_time_ms"], errors="coerce").dropna().to_numpy()
    if latencies.size > 0:
        avg_ms = round(float(np.mean(latencies)), 2)
        min_ms = round(float(np.min(latencies)), 2)
        max_ms = round(float(np.max(latencies)), 2)
        p50_ms = round(float(np.percentile(latencies, 50)), 2)
        p95_ms = round(float(np.percentile(latencies, 95)), 2)
        p99_ms = round(float(np.percentile(latencies, 99)), 2)
        std_ms = round(float(np.std(latencies)), 2)
    else:
        avg_ms = min_ms = max_ms = p50_ms = p95_ms = p99_ms = std_ms = None

    def _col_mean(col: str) -> Optional[float]:
        if col not in df.columns:
            return None
        vals = pd.to_numeric(df[col], errors="coerce").dropna()
        return round(float(vals.mean()), 2) if not vals.empty else None

    # Apdex calculation: Satisfied <= T, Tolerating <= 4T, Frustrated > 4T or down
    t_ms = max(100.0, float(degraded_threshold_ms))
    satisfied = 0
    tolerating = 0
    for row in checks:
        if row["status"] == "down":
            continue
        rt = row.get("response_time_ms")
        if rt is None:
            continue
        if rt <= t_ms:
            satisfied += 1
        elif rt <= 4.0 * t_ms:
            tolerating += 1
    apdex_score = round((satisfied + 0.5 * tolerating) / total, 3)

    resolved_durations = [
        float(i["duration_seconds"])
        for i in incidents
        if i.get("status") == "resolved" and i.get("duration_seconds") is not None
    ]
    mttr_seconds = (
        round(float(np.mean(resolved_durations)), 1) if resolved_durations else None
    )
    total_downtime = round(sum(resolved_durations), 1)

    return {
        "total_checks": total,
        "up_checks": up_count,
        "degraded_checks": degraded_count,
        "down_checks": down_count,
        "uptime_pct": uptime_pct,
        "healthy_pct": healthy_pct,
        "avg_ms": avg_ms,
        "min_ms": min_ms,
        "max_ms": max_ms,
        "p50_ms": p50_ms,
        "p95_ms": p95_ms,
        "p99_ms": p99_ms,
        "std_ms": std_ms,
        "avg_dns_ms": _col_mean("dns_time_ms"),
        "avg_connect_ms": _col_mean("connect_time_ms"),
        "avg_tls_ms": _col_mean("tls_time_ms"),
        "avg_ttfb_ms": _col_mean("ttfb_ms"),
        "apdex_score": apdex_score,
        "incident_count": len(incidents),
        "open_incidents": sum(1 for i in incidents if i["status"] == "open"),
        "mttr_seconds": mttr_seconds,
        "total_downtime_seconds": total_downtime,
    }


def compute_global_overview(db: Database) -> Dict[str, Any]:
    """Aggregate KPIs across all configured monitors."""
    monitors = db.list_monitors()
    total_monitors = len(monitors)
    counts = {"up": 0, "degraded": 0, "down": 0, "pending": 0, "paused": 0}
    latencies: List[float] = []

    for m in monitors:
        st = m.get("status") or "pending"
        counts[st] = counts.get(st, 0) + 1
        if m.get("last_response_time_ms") is not None and m.get("is_active"):
            latencies.append(float(m["last_response_time_ms"]))

    since_24h = _since_iso(24)
    all_checks_24h: List[Dict[str, Any]] = []
    for m in monitors:
        all_checks_24h.extend(db.get_check_results(m["id"], limit=500, since_iso=since_24h))

    if all_checks_24h:
        df = pd.DataFrame(all_checks_24h)
        available = int(((df["status"] == "up") | (df["status"] == "degraded")).sum())
        overall_uptime_24h = round((available / len(df)) * 100.0, 2)
    else:
        overall_uptime_24h = None

    incidents = db.list_incidents(limit=200)
    open_incidents = sum(1 for i in incidents if i["status"] == "open")

    return {
        "total_monitors": total_monitors,
        "up": counts["up"],
        "degraded": counts["degraded"],
        "down": counts["down"],
        "pending": counts["pending"],
        "paused": counts["paused"],
        "avg_response_time_ms": round(float(np.mean(latencies)), 1) if latencies else None,
        "overall_uptime_24h": overall_uptime_24h,
        "open_incidents": open_incidents,
        "total_checks_24h": len(all_checks_24h),
    }


def build_plotly_report_charts(
    monitor: Dict[str, Any], checks: List[Dict[str, Any]]
) -> Dict[str, str]:
    """Build interactive Plotly chart JSON specs for the detailed monitor report."""
    ordered = list(reversed(checks))
    times = [c["checked_at"] for c in ordered]
    total_ms = [c.get("response_time_ms") for c in ordered]
    ttfb_ms = [c.get("ttfb_ms") for c in ordered]
    dns_ms = [c.get("dns_time_ms") for c in ordered]

    latency_fig = go.Figure()
    latency_fig.add_trace(
        go.Scatter(
            x=times,
            y=total_ms,
            mode="lines+markers",
            name="Total Response (ms)",
            line={"color": "#38bdf8", "width": 2.5},
            marker={"size": 5},
        )
    )
    latency_fig.add_trace(
        go.Scatter(
            x=times,
            y=ttfb_ms,
            mode="lines",
            name="TTFB (ms)",
            line={"color": "#a78bfa", "width": 1.8, "dash": "dot"},
        )
    )
    latency_fig.add_trace(
        go.Scatter(
            x=times,
            y=dns_ms,
            mode="lines",
            name="DNS (ms)",
            line={"color": "#34d399", "width": 1.5},
        )
    )
    latency_fig.add_hline(
        y=monitor.get("degraded_threshold_ms", 1500),
        line_dash="dash",
        line_color="#f59e0b",
        annotation_text="Degraded Threshold",
    )
    latency_fig.update_layout(
        template="plotly_dark",
        paper_bgcolor="rgba(0,0,0,0)",
        plot_bgcolor="rgba(15,23,42,0.45)",
        margin={"l": 45, "r": 20, "t": 35, "b": 40},
        xaxis_title="Checked At (UTC)",
        yaxis_title="Latency (ms)",
        legend={"orientation": "h", "y": 1.12},
        height=340,
    )

    # Status distribution donut
    up_n = sum(1 for c in ordered if c["status"] == "up")
    deg_n = sum(1 for c in ordered if c["status"] == "degraded")
    down_n = sum(1 for c in ordered if c["status"] == "down")
    status_fig = go.Figure(
        data=[
            go.Pie(
                labels=["Up", "Degraded", "Down"],
                values=[up_n, deg_n, down_n],
                hole=0.58,
                marker={"colors": ["#10b981", "#f59e0b", "#ef4444"]},
            )
        ]
    )
    status_fig.update_layout(
        template="plotly_dark",
        paper_bgcolor="rgba(0,0,0,0)",
        margin={"l": 20, "r": 20, "t": 30, "b": 20},
        height=300,
    )

    # Latency distribution histogram
    valid_latencies = [c["response_time_ms"] for c in ordered if c.get("response_time_ms") is not None]
    hist_fig = go.Figure(
        data=[
            go.Histogram(
                x=valid_latencies,
                nbinsx=20,
                marker_color="#38bdf8",
                opacity=0.85,
            )
        ]
    )
    hist_fig.update_layout(
        template="plotly_dark",
        paper_bgcolor="rgba(0,0,0,0)",
        plot_bgcolor="rgba(15,23,42,0.45)",
        margin={"l": 45, "r": 20, "t": 30, "b": 40},
        xaxis_title="Response Time (ms)",
        yaxis_title="Frequency",
        height=300,
    )

    return {
        "latency_chart_json": pio.to_json(latency_fig),
        "status_chart_json": pio.to_json(status_fig),
        "histogram_chart_json": pio.to_json(hist_fig),
    }


def export_checks_csv(checks: List[Dict[str, Any]]) -> str:
    """Serialize check results to CSV using pandas."""
    if not checks:
        return "checked_at,status,status_code,response_time_ms,dns_time_ms,connect_time_ms,tls_time_ms,ttfb_ms,content_size_bytes,redirect_count,error_message\n"
    columns = [
        "checked_at",
        "status",
        "status_code",
        "response_time_ms",
        "dns_time_ms",
        "connect_time_ms",
        "tls_time_ms",
        "ttfb_ms",
        "content_size_bytes",
        "redirect_count",
        "error_message",
    ]
    df = pd.DataFrame(checks)
    available_cols = [c for c in columns if c in df.columns]
    return df[available_cols].to_csv(index=False)
