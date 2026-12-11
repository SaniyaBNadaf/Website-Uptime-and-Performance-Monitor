(() => {
  const state = {
    monitors: [],
    incidents: [],
    alerts: [],
    selectedMonitorId: null,
    detailHours: 24,
    activeTab: "monitors",
    refreshTimer: null,
  };

  const els = {
    kpiTotal: document.getElementById("kpiTotal"),
    kpiPaused: document.getElementById("kpiPaused"),
    kpiUp: document.getElementById("kpiUp"),
    kpiDegraded: document.getElementById("kpiDegraded"),
    kpiDown: document.getElementById("kpiDown"),
    kpiOpenIncidents: document.getElementById("kpiOpenIncidents"),
    kpiAvgLatency: document.getElementById("kpiAvgLatency"),
    kpiUptime24h: document.getElementById("kpiUptime24h"),
    kpiChecks24h: document.getElementById("kpiChecks24h"),
    monitorsTableBody: document.getElementById("monitorsTableBody"),
    monitorsEmptyState: document.getElementById("monitorsEmptyState"),
    incidentsTableBody: document.getElementById("incidentsTableBody"),
    alertsTableBody: document.getElementById("alertsTableBody"),
    searchInput: document.getElementById("searchInput"),
    statusFilter: document.getElementById("statusFilter"),
    monitorFilters: document.getElementById("monitorFilters"),
    detailPanel: document.getElementById("detailPanel"),
    detailTitle: document.getElementById("detailTitle"),
    detailSubtitle: document.getElementById("detailSubtitle"),
    detailMetricsGrid: document.getElementById("detailMetricsGrid"),
    detailChecksBody: document.getElementById("detailChecksBody"),
    detailHoursSelect: document.getElementById("detailHoursSelect"),
    detailCheckNowBtn: document.getElementById("detailCheckNowBtn"),
    detailReportLink: document.getElementById("detailReportLink"),
    detailExportLink: document.getElementById("detailExportLink"),
    detailCloseBtn: document.getElementById("detailCloseBtn"),
    latencyChartSvg: document.getElementById("latencyChartSvg"),
    chartLegend: document.getElementById("chartLegend"),
    overviewChartsRow: document.getElementById("overviewChartsRow"),
    globalStatusSvg: document.getElementById("globalStatusSvg"),
    globalStatusLegend: document.getElementById("globalStatusLegend"),
    globalHistSvg: document.getElementById("globalHistSvg"),
    globalHistLegend: document.getElementById("globalHistLegend"),
    detailStatusSvg: document.getElementById("detailStatusSvg"),
    detailStatusLegend: document.getElementById("detailStatusLegend"),
    detailHistSvg: document.getElementById("detailHistSvg"),
    detailHistLegend: document.getElementById("detailHistLegend"),
    monitorModal: document.getElementById("monitorModal"),
    modalTitle: document.getElementById("modalTitle"),
    monitorForm: document.getElementById("monitorForm"),
    monitorIdInput: document.getElementById("monitorIdInput"),
    nameInput: document.getElementById("nameInput"),
    methodInput: document.getElementById("methodInput"),
    urlInput: document.getElementById("urlInput"),
    intervalInput: document.getElementById("intervalInput"),
    timeoutInput: document.getElementById("timeoutInput"),
    expectedStatusInput: document.getElementById("expectedStatusInput"),
    degradedInput: document.getElementById("degradedInput"),
    keywordInput: document.getElementById("keywordInput"),
    webhookInput: document.getElementById("webhookInput"),
    formError: document.getElementById("formError"),
    presetRow: document.getElementById("presetRow"),
    saveMonitorBtn: document.getElementById("saveMonitorBtn"),
    autoRefreshToggle: document.getElementById("autoRefreshToggle"),
    checkAllBtn: document.getElementById("checkAllBtn"),
    themeToggleBtn: document.getElementById("themeToggleBtn"),
    addMonitorBtn: document.getElementById("addMonitorBtn"),
    emptyAddBtn: document.getElementById("emptyAddBtn"),
    closeModalBtn: document.getElementById("closeModalBtn"),
    cancelModalBtn: document.getElementById("cancelModalBtn"),
    toast: document.getElementById("toast"),
  };

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => els.toast.classList.remove("show"), 3200);
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatTime(iso) {
    if (!iso) return "--";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString();
  }

  function formatLatency(ms) {
    if (ms === null || ms === undefined) return "--";
    return `${Math.round(ms)} ms`;
  }

  function formatBytes(bytes) {
    if (!bytes) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  async function loadOverview() {
    try {
      const data = await api("/api/overview");
      const o = data.overview;
      state.monitors = data.monitors || [];

      els.kpiTotal.textContent = o.total_monitors;
      els.kpiPaused.textContent = `${o.paused} paused`;
      els.kpiUp.textContent = o.up;
      els.kpiDegraded.textContent = o.degraded;
      els.kpiDown.textContent = o.down;
      els.kpiOpenIncidents.textContent = `${o.open_incidents} open incidents`;
      els.kpiAvgLatency.textContent =
        o.avg_response_time_ms !== null ? `${o.avg_response_time_ms} ms` : "--";
      els.kpiUptime24h.textContent =
        o.overall_uptime_24h !== null ? `${o.overall_uptime_24h}%` : "--";
      els.kpiChecks24h.textContent = `${o.total_checks_24h} checks in 24h`;

      renderMonitors();
      renderOverviewCharts();
      if (state.selectedMonitorId) {
        loadMonitorDetail(state.selectedMonitorId, false);
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderMonitors() {
    const q = els.searchInput.value.trim().toLowerCase();
    const filter = els.statusFilter.value;

    const filtered = state.monitors.filter((m) => {
      const matchesText =
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.url.toLowerCase().includes(q);
      const matchesStatus = filter === "all" || m.status === filter;
      return matchesText && matchesStatus;
    });

    if (state.monitors.length === 0) {
      els.monitorsTableBody.innerHTML = "";
      els.monitorsEmptyState.classList.remove("hidden");
      return;
    }

    els.monitorsEmptyState.classList.add("hidden");

    if (filtered.length === 0) {
      els.monitorsTableBody.innerHTML =
        '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:28px;">No monitors match your search/filter.</td></tr>';
      return;
    }

    els.monitorsTableBody.innerHTML = filtered
      .map((m) => {
        const bars = (m.recent_bars || []).slice(-30);
        const padCount = Math.max(0, 30 - bars.length);
        const barsHtml =
          '<div class="heartbeat-bars">' +
          '<span class="hb-bar" title="No data"></span>'.repeat(padCount) +
          bars
            .map(
              (b) =>
                `<span class="hb-bar ${escapeHtml(b.status)}" title="${escapeHtml(
                  b.status.toUpperCase()
                )} | ${formatLatency(b.response_time_ms)} | ${escapeHtml(
                  b.checked_at
                )}"></span>`
            )
            .join("") +
          "</div>";

        let sslText = "N/A";
        if (m.ssl_days_remaining !== null && m.ssl_days_remaining !== undefined) {
          const cls = m.ssl_days_remaining <= 14 ? "text-down" : "text-up";
          sslText = `<span class="${cls}">${m.ssl_days_remaining}d left</span>`;
        }

        const uptimeText =
          m.uptime_24h !== null && m.uptime_24h !== undefined ? `${m.uptime_24h}%` : "--";
        const pauseLabel = m.is_active ? "Pause" : "Resume";

        return `
          <tr class="monitor-row" data-id="${m.id}">
            <td>
              <div class="monitor-name">${escapeHtml(m.name)}</div>
              <div class="monitor-url" title="${escapeHtml(m.url)}">${escapeHtml(m.method)} · ${escapeHtml(m.url)}</div>
            </td>
            <td>
              <span class="badge badge-${escapeHtml(m.status)}">
                <span class="pulse-dot"></span>${escapeHtml(m.status)}
              </span>
            </td>
            <td>${barsHtml}</td>
            <td>${formatLatency(m.last_response_time_ms)}</td>
            <td>${uptimeText}</td>
            <td>${sslText}</td>
            <td style="font-size:0.8rem;color:var(--text-muted);">${escapeHtml(formatTime(m.last_checked_at))}</td>
            <td onclick="event.stopPropagation()">
              <div class="actions-cell">
                <button class="btn btn-sm" data-action="check" data-id="${m.id}" type="button">Check</button>
                <button class="btn btn-sm" data-action="toggle" data-id="${m.id}" type="button">${pauseLabel}</button>
                <button class="btn btn-sm" data-action="edit" data-id="${m.id}" type="button">Edit</button>
                <button class="btn btn-sm btn-danger" data-action="delete" data-id="${m.id}" type="button">Del</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  async function loadIncidents() {
    try {
      const data = await api("/api/incidents");
      state.incidents = data.incidents || [];
      if (!state.incidents.length) {
        els.incidentsTableBody.innerHTML =
          '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:28px;">No incidents recorded yet.</td></tr>';
        return;
      }
      els.incidentsTableBody.innerHTML = state.incidents
        .map(
          (i) => `
          <tr>
            <td><strong>${escapeHtml(i.monitor_name)}</strong><div class="monitor-url">${escapeHtml(i.monitor_url)}</div></td>
            <td><span class="badge ${i.severity === "critical" ? "badge-down" : "badge-degraded"}">${escapeHtml(i.severity)}</span></td>
            <td><span class="badge ${i.status === "open" ? "badge-down" : "badge-up"}">${escapeHtml(i.status)}</span></td>
            <td>${escapeHtml(i.cause)}</td>
            <td style="font-size:0.8rem;">${escapeHtml(formatTime(i.started_at))}</td>
            <td style="font-size:0.8rem;">${i.resolved_at ? escapeHtml(formatTime(i.resolved_at)) : "Ongoing"}</td>
            <td>${i.duration_seconds !== null && i.duration_seconds !== undefined ? `${i.duration_seconds}s` : "--"}</td>
          </tr>
        `
        )
        .join("");
    } catch (err) {
      showToast(err.message);
    }
  }

  async function loadAlerts() {
    try {
      const data = await api("/api/alerts");
      state.alerts = data.alerts || [];
      if (!state.alerts.length) {
        els.alertsTableBody.innerHTML =
          '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:28px;">No alerts logged yet.</td></tr>';
        return;
      }
      els.alertsTableBody.innerHTML = state.alerts
        .map(
          (a) => `
          <tr>
            <td style="font-size:0.8rem;">${escapeHtml(formatTime(a.created_at))}</td>
            <td><strong>${escapeHtml(a.monitor_name)}</strong></td>
            <td><span class="badge badge-${a.event_type === "recovered" ? "up" : a.event_type === "down" ? "down" : "degraded"}">${escapeHtml(a.event_type)}</span></td>
            <td>${escapeHtml(a.channel)}</td>
            <td>${a.delivered ? "Yes" : "Failed"} (${escapeHtml(a.delivery_detail)})</td>
            <td style="font-size:0.82rem;">${escapeHtml(a.message)}</td>
          </tr>
        `
        )
        .join("");
    } catch (err) {
      showToast(err.message);
    }
  }

  async function loadMonitorDetail(monitorId, scrollIntoView = true) {
    state.selectedMonitorId = monitorId;
    try {
      const data = await api(`/api/monitors/${monitorId}?hours=${state.detailHours}&limit=200`);
      const m = data.monitor;
      const met = data.metrics;
      const checks = data.checks || [];

      els.detailPanel.classList.remove("hidden");
      els.detailTitle.textContent = `${m.name} (${m.status.toUpperCase()})`;
      const sslInfo =
        m.ssl_days_remaining !== null && m.ssl_days_remaining !== undefined
          ? ` · SSL: ${m.ssl_days_remaining}d left (${m.ssl_issuer || "Unknown Issuer"})`
          : "";
      els.detailSubtitle.textContent = `${m.method} ${m.url} · Interval ${m.interval_seconds}s · Threshold ${m.degraded_threshold_ms} ms${sslInfo}`;

      els.detailReportLink.href = `/monitors/${m.id}/report?hours=${state.detailHours}`;
      els.detailExportLink.href = `/api/monitors/${m.id}/export`;

      const metricCards = [
        ["Uptime", met.uptime_pct !== null ? `${met.uptime_pct}%` : "--"],
        ["Apdex", met.apdex_score !== null ? met.apdex_score : "--"],
        ["Avg Latency", formatLatency(met.avg_ms)],
        ["P50 (Median)", formatLatency(met.p50_ms)],
        ["P95 Latency", formatLatency(met.p95_ms)],
        ["P99 Latency", formatLatency(met.p99_ms)],
        ["Avg DNS / TCP", `${formatLatency(met.avg_dns_ms)} / ${formatLatency(met.avg_connect_ms)}`],
        ["Avg TLS / TTFB", `${formatLatency(met.avg_tls_ms)} / ${formatLatency(met.avg_ttfb_ms)}`],
      ];

      els.detailMetricsGrid.innerHTML = metricCards
        .map(
          ([label, val]) => `
          <div class="metric-box">
            <div class="label">${escapeHtml(label)}</div>
            <div class="val">${escapeHtml(val)}</div>
          </div>
        `
        )
        .join("");

      renderSvgLatencyChart(checks, m.degraded_threshold_ms);
      renderSvgStatusDonut(els.detailStatusSvg, els.detailStatusLegend, checks);
      renderSvgLatencyHistogram(els.detailHistSvg, els.detailHistLegend, checks);

      if (!checks.length) {
        els.detailChecksBody.innerHTML =
          '<tr><td colspan="10" style="text-align:center;color:var(--text-muted);padding:20px;">No checks recorded in this time window yet.</td></tr>';
      } else {
        els.detailChecksBody.innerHTML = checks
          .slice(0, 40)
          .map(
            (c) => `
            <tr>
              <td style="font-size:0.78rem;">${escapeHtml(formatTime(c.checked_at))}</td>
              <td><span class="badge badge-${escapeHtml(c.status)}">${escapeHtml(c.status)}</span></td>
              <td>${c.status_code ?? "--"}</td>
              <td>${formatLatency(c.response_time_ms)}</td>
              <td>${formatLatency(c.dns_time_ms)}</td>
              <td>${formatLatency(c.connect_time_ms)}</td>
              <td>${formatLatency(c.tls_time_ms)}</td>
              <td>${formatLatency(c.ttfb_ms)}</td>
              <td>${formatBytes(c.content_size_bytes)}</td>
              <td style="font-size:0.78rem;color:var(--text-muted);">${escapeHtml(c.error_message || "OK")}</td>
            </tr>
          `
          )
          .join("");
      }

      if (scrollIntoView) {
        els.detailPanel.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderSvgLatencyChart(checks, thresholdMs) {
    const svg = els.latencyChartSvg;
    const ordered = checks
      .slice()
      .reverse()
      .filter((c) => c.response_time_ms !== null && c.response_time_ms !== undefined);

    if (ordered.length < 1) {
      svg.innerHTML =
        '<text x="400" y="110" text-anchor="middle" fill="#94a3b8" font-size="14">No latency samples yet. Click "Check Now" to probe.</text>';
      els.chartLegend.textContent = "";
      return;
    }

    const w = 800;
    const h = 220;
    const padL = 46;
    const padR = 16;
    const padT = 18;
    const padB = 26;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const values = ordered.map((c) => Number(c.response_time_ms));
    const maxVal = Math.max(...values, thresholdMs || 0, 100) * 1.1;

    const points = ordered.map((c, idx) => {
      const x =
        ordered.length === 1
          ? padL + plotW / 2
          : padL + (idx / (ordered.length - 1)) * plotW;
      const y = padT + plotH - (Number(c.response_time_ms) / maxVal) * plotH;
      return { x, y, c };
    });

    const polyPoints = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const areaPoints =
      `${points[0].x.toFixed(1)},${padT + plotH} ` +
      polyPoints +
      ` ${points[points.length - 1].x.toFixed(1)},${padT + plotH}`;

    const threshY = padT + plotH - (Math.min(thresholdMs, maxVal) / maxVal) * plotH;

    const gridLines = [0, 0.25, 0.5, 0.75, 1]
      .map((ratio) => {
        const y = padT + plotH - ratio * plotH;
        const label = Math.round(ratio * maxVal);
        return `
          <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="rgba(148,163,184,0.16)" stroke-width="1" />
          <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#94a3b8" font-size="10">${label}</text>
        `;
      })
      .join("");

    const dots = points
      .map((p) => {
        const color =
          p.c.status === "down"
            ? "#ef4444"
            : p.c.status === "degraded"
            ? "#f59e0b"
            : "#38bdf8";
        return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="${color}">
          <title>${escapeHtml(p.c.checked_at)} · ${Math.round(p.c.response_time_ms)} ms (${escapeHtml(p.c.status)})</title>
        </circle>`;
      })
      .join("");

    svg.innerHTML = `
      <defs>
        <linearGradient id="latGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.35" />
          <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      ${gridLines}
      <line x1="${padL}" y1="${threshY}" x2="${w - padR}" y2="${threshY}" stroke="#f59e0b" stroke-dasharray="5,4" stroke-width="1.4" />
      <text x="${w - padR}" y="${Math.max(12, threshY - 5)}" text-anchor="end" fill="#f59e0b" font-size="10">Threshold: ${thresholdMs} ms</text>
      <polygon points="${areaPoints}" fill="url(#latGrad)" />
      <polyline fill="none" stroke="#38bdf8" stroke-width="2.2" points="${polyPoints}" />
      ${dots}
    `;

    els.chartLegend.textContent = `${ordered.length} samples · Peak ${Math.round(Math.max(...values))} ms`;
  }

  function renderOverviewCharts() {
    const allChecks = [];
    state.monitors.forEach((m) => {
      (m.recent_bars || []).forEach((b) => allChecks.push(b));
    });
    if (!allChecks.length) {
      els.overviewChartsRow.classList.add("hidden");
      return;
    }
    els.overviewChartsRow.classList.remove("hidden");
    renderSvgStatusDonut(els.globalStatusSvg, els.globalStatusLegend, allChecks);
    renderSvgLatencyHistogram(els.globalHistSvg, els.globalHistLegend, allChecks);
  }

  function renderSvgStatusDonut(svg, legendEl, checks) {
    if (!svg) return;
    if (!checks || !checks.length) {
      svg.innerHTML =
        '<text x="220" y="105" text-anchor="middle" fill="#94a3b8" font-size="13">No check samples yet</text>';
      if (legendEl) legendEl.textContent = "";
      return;
    }

    const counts = { up: 0, degraded: 0, down: 0 };
    checks.forEach((c) => {
      if (counts[c.status] !== undefined) counts[c.status] += 1;
    });
    const total = counts.up + counts.degraded + counts.down;
    if (!total) {
      svg.innerHTML =
        '<text x="220" y="105" text-anchor="middle" fill="#94a3b8" font-size="13">No check samples yet</text>';
      return;
    }

    const cx = 112;
    const cy = 105;
    const r = 62;
    const circ = 2 * Math.PI * r;
    const segments = [
      { key: "up", label: "Up", count: counts.up, color: "#10b981" },
      { key: "degraded", label: "Degraded", count: counts.degraded, color: "#f59e0b" },
      { key: "down", label: "Down", count: counts.down, color: "#ef4444" },
    ];

    let offset = 0;
    const arcsHtml = segments
      .filter((s) => s.count > 0)
      .map((s) => {
        const len = (s.count / total) * circ;
        const pct = ((s.count / total) * 100).toFixed(1);
        const arc = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.color}" stroke-width="24"
          stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}"
          stroke-dashoffset="${(-offset).toFixed(2)}"
          transform="rotate(-90 ${cx} ${cy})">
          <title>${s.label}: ${s.count} (${pct}%)</title>
        </circle>`;
        offset += len;
        return arc;
      })
      .join("");

    const availPct = (((counts.up + counts.degraded) / total) * 100).toFixed(1);
    const legendHtml = segments
      .map((s, idx) => {
        const y = 66 + idx * 38;
        const pct = ((s.count / total) * 100).toFixed(1);
        return `
          <rect x="225" y="${y - 10}" width="12" height="12" rx="3" fill="${s.color}" />
          <text x="245" y="${y}" fill="currentColor" font-size="13" font-weight="600">${s.label}</text>
          <text x="415" y="${y}" text-anchor="end" fill="#94a3b8" font-size="12.5">${s.count} (${pct}%)</text>
        `;
      })
      .join("");

    svg.innerHTML = `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(148,163,184,0.18)" stroke-width="24" />
      ${arcsHtml}
      <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="currentColor" font-size="19" font-weight="700">${availPct}%</text>
      <text x="${cx}" y="${cy + 16}" text-anchor="middle" fill="#94a3b8" font-size="11">${total} checks</text>
      ${legendHtml}
    `;
    if (legendEl) legendEl.textContent = `${total} total checks`;
  }

  function renderSvgLatencyHistogram(svg, legendEl, checks) {
    if (!svg) return;
    const vals = (checks || [])
      .map((c) => Number(c.response_time_ms))
      .filter((v) => Number.isFinite(v) && v >= 0);

    if (!vals.length) {
      svg.innerHTML =
        '<text x="260" y="105" text-anchor="middle" fill="#94a3b8" font-size="13">No latency samples yet</text>';
      if (legendEl) legendEl.textContent = "";
      return;
    }

    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(10, maxV - minV);
    const low = Math.max(0, Math.floor(minV));
    const high = Math.ceil(minV === maxV ? minV + span : maxV);
    const binCount = Math.min(10, Math.max(5, Math.ceil(Math.sqrt(vals.length))));
    const binWidth = Math.max(1, (high - low) / binCount);

    const bins = Array.from({ length: binCount }, (_, i) => ({
      start: low + i * binWidth,
      end: low + (i + 1) * binWidth,
      count: 0,
    }));

    vals.forEach((v) => {
      let idx = Math.floor((v - low) / binWidth);
      if (idx >= binCount) idx = binCount - 1;
      if (idx < 0) idx = 0;
      bins[idx].count += 1;
    });

    const maxCount = Math.max(...bins.map((b) => b.count), 1);
    const w = 520;
    const h = 210;
    const padL = 38;
    const padR = 14;
    const padT = 22;
    const padB = 34;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const slotW = plotW / binCount;
    const barW = Math.max(8, slotW - 8);

    const gridHtml = [0, 0.5, 1]
      .map((ratio) => {
        const y = padT + plotH - ratio * plotH;
        const label = Math.round(ratio * maxCount);
        return `
          <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="rgba(148,163,184,0.16)" stroke-width="1" />
          <text x="${padL - 6}" y="${y + 4}" text-anchor="end" fill="#94a3b8" font-size="10">${label}</text>
        `;
      })
      .join("");

    const barsHtml = bins
      .map((b, i) => {
        const barH = (b.count / maxCount) * plotH;
        const x = padL + i * slotW + (slotW - barW) / 2;
        const y = padT + plotH - barH;
        const rangeLabel = `${Math.round(b.start)}–${Math.round(b.end)} ms`;
        const showTick = binCount <= 7 || i % 2 === 0 || i === binCount - 1;
        return `
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, barH).toFixed(1)}" rx="3" fill="#38bdf8" opacity="0.88">
            <title>${rangeLabel}: ${b.count} check(s)</title>
          </rect>
          ${b.count > 0 ? `<text x="${(x + barW / 2).toFixed(1)}" y="${Math.max(12, y - 4).toFixed(1)}" text-anchor="middle" fill="#94a3b8" font-size="10">${b.count}</text>` : ""}
          ${showTick ? `<text x="${(x + barW / 2).toFixed(1)}" y="${h - 10}" text-anchor="middle" fill="#94a3b8" font-size="9.5">${Math.round(b.start)}</text>` : ""}
        `;
      })
      .join("");

    svg.innerHTML = `
      ${gridHtml}
      ${barsHtml}
      <text x="${w - padR}" y="${h - 10}" text-anchor="end" fill="#94a3b8" font-size="9.5">ms</text>
    `;
    if (legendEl) legendEl.textContent = `${Math.round(minV)}–${Math.round(maxV)} ms (${vals.length} samples)`;
  }

  function openModal(monitor = null) {
    els.formError.textContent = "";
    if (monitor) {
      els.modalTitle.textContent = "Edit Monitor";
      els.presetRow.classList.add("hidden");
      els.monitorIdInput.value = monitor.id;
      els.nameInput.value = monitor.name;
      els.methodInput.value = monitor.method;
      els.urlInput.value = monitor.url;
      els.intervalInput.value = monitor.interval_seconds;
      els.timeoutInput.value = monitor.timeout_seconds;
      els.expectedStatusInput.value = monitor.expected_status;
      els.degradedInput.value = monitor.degraded_threshold_ms;
      els.keywordInput.value = monitor.keyword || "";
      els.webhookInput.value = monitor.webhook_url || "";
    } else {
      els.modalTitle.textContent = "Add Website Monitor";
      els.presetRow.classList.remove("hidden");
      els.monitorForm.reset();
      els.monitorIdInput.value = "";
      els.intervalInput.value = 60;
      els.timeoutInput.value = 10;
      els.expectedStatusInput.value = 200;
      els.degradedInput.value = 1500;
    }
    els.monitorModal.classList.add("open");
    els.nameInput.focus();
  }

  function closeModal() {
    els.monitorModal.classList.remove("open");
  }

  // Event bindings
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.activeTab = btn.dataset.tab;
      ["monitors", "incidents", "alerts"].forEach((t) => {
        document.getElementById(`tab-${t}`).classList.toggle("hidden", t !== state.activeTab);
      });
      els.monitorFilters.classList.toggle("hidden", state.activeTab !== "monitors");
      if (state.activeTab === "incidents") loadIncidents();
      if (state.activeTab === "alerts") loadAlerts();
    });
  });

  els.searchInput.addEventListener("input", renderMonitors);
  els.statusFilter.addEventListener("change", renderMonitors);

  els.monitorsTableBody.addEventListener("click", async (e) => {
    const actionBtn = e.target.closest("button[data-action]");
    if (actionBtn) {
      const id = Number(actionBtn.dataset.id);
      const action = actionBtn.dataset.action;
      const mon = state.monitors.find((x) => x.id === id);

      if (action === "check") {
        actionBtn.disabled = true;
        actionBtn.textContent = "...";
        try {
          await api(`/api/monitors/${id}/check`, { method: "POST" });
          showToast(`Checked ${mon ? mon.name : "monitor"}`);
          await loadOverview();
        } catch (err) {
          showToast(err.message);
        } finally {
          actionBtn.disabled = false;
          actionBtn.textContent = "Check";
        }
      } else if (action === "toggle" && mon) {
        try {
          await api(`/api/monitors/${id}`, {
            method: "PUT",
            body: JSON.stringify({ is_active: !mon.is_active }),
          });
          showToast(mon.is_active ? `Paused ${mon.name}` : `Resumed ${mon.name}`);
          await loadOverview();
        } catch (err) {
          showToast(err.message);
        }
      } else if (action === "edit" && mon) {
        openModal(mon);
      } else if (action === "delete" && mon) {
        if (!confirm(`Delete monitor "${mon.name}" and all its history?`)) return;
        try {
          await api(`/api/monitors/${id}`, { method: "DELETE" });
          if (state.selectedMonitorId === id) {
            state.selectedMonitorId = null;
            els.detailPanel.classList.add("hidden");
          }
          showToast(`Deleted ${mon.name}`);
          await loadOverview();
        } catch (err) {
          showToast(err.message);
        }
      }
      return;
    }

    const row = e.target.closest("tr.monitor-row");
    if (row) {
      loadMonitorDetail(Number(row.dataset.id), true);
    }
  });

  els.detailHoursSelect.addEventListener("change", () => {
    state.detailHours = Number(els.detailHoursSelect.value);
    if (state.selectedMonitorId) {
      loadMonitorDetail(state.selectedMonitorId, false);
    }
  });

  els.detailCheckNowBtn.addEventListener("click", async () => {
    if (!state.selectedMonitorId) return;
    els.detailCheckNowBtn.disabled = true;
    try {
      await api(`/api/monitors/${state.selectedMonitorId}/check`, { method: "POST" });
      showToast("Probe completed");
      await loadOverview();
    } catch (err) {
      showToast(err.message);
    } finally {
      els.detailCheckNowBtn.disabled = false;
    }
  });

  els.detailCloseBtn.addEventListener("click", () => {
    state.selectedMonitorId = null;
    els.detailPanel.classList.add("hidden");
  });

  els.addMonitorBtn.addEventListener("click", () => openModal());
  els.emptyAddBtn.addEventListener("click", () => openModal());
  els.closeModalBtn.addEventListener("click", closeModal);
  els.cancelModalBtn.addEventListener("click", closeModal);

  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      els.nameInput.value = btn.dataset.name;
      els.urlInput.value = btn.dataset.url;
      els.keywordInput.value = btn.dataset.keyword || "";
    });
  });

  els.monitorForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    els.formError.textContent = "";
    els.saveMonitorBtn.disabled = true;
    els.saveMonitorBtn.textContent = "Saving...";

    const id = els.monitorIdInput.value;
    const payload = {
      name: els.nameInput.value,
      method: els.methodInput.value,
      url: els.urlInput.value,
      interval_seconds: Number(els.intervalInput.value),
      timeout_seconds: Number(els.timeoutInput.value),
      expected_status: Number(els.expectedStatusInput.value),
      degraded_threshold_ms: Number(els.degradedInput.value),
      keyword: els.keywordInput.value,
      webhook_url: els.webhookInput.value,
    };

    try {
      if (id) {
        await api(`/api/monitors/${id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        showToast("Monitor updated");
      } else {
        const res = await api("/api/monitors", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showToast("Monitor added & initial probe finished");
        if (res.monitor && res.monitor.id) {
          state.selectedMonitorId = res.monitor.id;
        }
      }
      closeModal();
      await loadOverview();
    } catch (err) {
      els.formError.textContent = err.message;
    } finally {
      els.saveMonitorBtn.disabled = false;
      els.saveMonitorBtn.textContent = "Save Monitor";
    }
  });

  els.checkAllBtn.addEventListener("click", async () => {
    els.checkAllBtn.disabled = true;
    els.checkAllBtn.textContent = "Checking...";
    try {
      const res = await api("/api/monitors/check-all", { method: "POST" });
      showToast(`Checked ${res.checked_count} active monitor(s)`);
      await loadOverview();
    } catch (err) {
      showToast(err.message);
    } finally {
      els.checkAllBtn.disabled = false;
      els.checkAllBtn.textContent = "Check All Now";
    }
  });

  // Theme persistence
  const savedTheme = localStorage.getItem("pw_theme") || "dark";
  if (savedTheme === "light") {
    document.documentElement.setAttribute("data-theme", "light");
  }
  els.themeToggleBtn.addEventListener("click", () => {
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    const next = isLight ? "dark" : "light";
    if (next === "light") {
      document.documentElement.setAttribute("data-theme", "light");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    localStorage.setItem("pw_theme", next);
  });

  function setupAutoRefresh() {
    clearInterval(state.refreshTimer);
    if (els.autoRefreshToggle.checked) {
      state.refreshTimer = setInterval(() => {
        loadOverview();
        if (state.activeTab === "incidents") loadIncidents();
        if (state.activeTab === "alerts") loadAlerts();
      }, 15000);
    }
  }

  els.autoRefreshToggle.addEventListener("change", setupAutoRefresh);

  // Boot
  loadOverview();
  setupAutoRefresh();
})();
