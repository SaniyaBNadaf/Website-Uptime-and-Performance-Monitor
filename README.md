# NetBeacon — Explainable Website Health & Speed Observatory

A full-stack **Website Uptime, 4-Stage Speed Waterfall, SSL & SLA Observatory** built with **Python, Flask, SQLite, Pandas, NumPy, and Plotly**, designed to be both visually distinctive and effortless to explain.

## What Makes NetBeacon Unique (Easy 30-Second Pitch)

1. **0–100 Fleet Health Score + Plain-English Diagnosis**: Combines 24-hour availability, response speed vs. threshold, and SSL expiry into a single 0–100 score with a clear human-readable verdict (e.g., *Fast & Healthy*, *Slow Server (TTFB)*, *Outage Detected*, *SSL Expiring Soon*).
2. **4-Stage Request Journey Waterfall**: Splits every probe into **DNS Lookup → TCP Connect → TLS Handshake → Server Processing**, shown both per website card and in a **Side-by-Side Speed Comparison** widget so you immediately see *where* slowdowns happen.
3. **Bento Observatory Cards + 1-Click Demo Pack**: Clean studio card layout (with Dark/Light mode toggle), 24-check heartbeat strips, deep-dive SVG history chart, and a 1-click **Load 3 Demo Sites** button for instant demos.
4. **Automatic Incident & Alert Lifecycle**: Opens incidents on outages/slowdowns, calculates downtime & MTTR upon recovery, logs alerts locally, and optionally posts JSON payloads to a webhook.
5. **Interactive SLA Reports & CSV Export**: Powered by `pandas`, `numpy`, and `plotly` for P50/P95/P99 percentiles, Apdex user-satisfaction score, interactive charts (`/monitors/<id>/report`), and CSV exports.

## Quick Start in VS Code

1. Open `Website-Uptime-and-Performance-Monitor` in **VS Code**.
2. Press **F5** (uses `Run NetBeacon (Uptime Observatory)` in `.vscode/launch.json`), or run in terminal:
   ```powershell
   .\venv\Scripts\python.exe app.py
   ```
3. Open **http://127.0.0.1:5000** in your browser.

## Running Tests

```powershell
.\venv\Scripts\python.exe -m unittest discover -s tests -v
```
