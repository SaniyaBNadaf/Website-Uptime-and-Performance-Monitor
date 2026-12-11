# PulseWatch — Website Uptime & Performance Monitor

A full-stack Website Uptime, Latency, SSL & SLA Monitoring application built with Python, Flask, SQLite, Pandas, NumPy, and Plotly, designed to run directly in VS Code.

## Features

- Real-Time HTTP/HTTPS Monitoring: Configurable method (`GET`, `HEAD`, `POST`), check interval, request timeout, expected status code, and response body keyword verification.
- Network Timing Breakdown: Measures DNS resolution, TCP connect, TLS handshake, TTFB (Time To First Byte), and Total Response Time (ms) on every probe.
- SSL Certificate Monitoring: Inspects HTTPS peer certificates for issuer details, expiration timestamp, and days remaining with automatic expiration warning alerts.
- Background Scheduler: Concurrent `ThreadPoolExecutor` worker pool that automatically checks active monitors on schedule without blocking the web UI.
- Incident & Alert Lifecycle: Automatically opens incidents on `down`/`degraded` transitions, calculates downtime & MTTR upon recovery, logs alerts locally, and optionally sends JSON payloads to a configured webhook URL.
- Analytics & Reports: Uses `pandas`, `numpy`, and `plotly` to compute Uptime %, P50/P95/P99 latency percentiles, Apdex score, interactive Plotly charts (`/monitors/<id>/report`), and CSV exports (`/api/monitors/<id>/export`).
- Modern Dashboard UI**: Dark/light theme toggle, 30-check heartbeat bars, live search/status filter, native SVG latency chart, and auto-refresh.

## Project Structure

```text
Website-Uptime-and-Performance-Monitor/
├── app.py                  # Flask application factory, routes & REST API
├── config.py               # Environment-driven configuration
├── database.py             # Thread-safe SQLite persistence (WAL mode)
├── monitor_engine.py       # HTTP/DNS/TCP/TLS probe engine, scheduler & alerts
├── analytics.py            # Pandas/NumPy SLA metrics, Plotly charts & CSV export
├── requirements.txt        # Python dependencies
├── templates/
│   ├── index.html          # Main NOC dashboard
│   └── report.html         # Detailed Plotly SLA & latency report
├── static/
│   ├── css/style.css       # Dashboard styles (dark & light themes)
│   └── js/app.js           # Interactive UI & SVG latency chart
├── tests/
│   └── test_monitor.py     # End-to-end API, probe, incident & analytics tests
└── .vscode/
    ├── launch.json         # VS Code run/debug configurations
    └── settings.json       # Workspace Python interpreter & test settings
```

## Live Demo

Access PulseWatch here: https://website-uptime-and-performance-monitor-2.onrender.com/

## Quick Start in VS Code (Local Setup)

1. Open the folder `Website-Uptime-and-Performance-Monitor` in VS Code.
2. Open a terminal in VS Code (`Ctrl + ~`) and run the app using the existing virtual environment:

   ```powershell
   .\venv\Scripts\python.exe app.py
   ```

   *(Or press F5 using the included `.vscode/launch.json` configuration.)*

3. Open your browser and visit http://127.0.0.1:5000

## Running Tests

```powershell
.\venv\Scripts\python.exe -m unittest discover -s tests -v
```
