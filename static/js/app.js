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
    globalHealthScore: document.getElementById("globalHealthScore"),
    healthRingFill: document.getElementById("healthRingFill"),
    plainSummaryText: document.getElementById("plainSummaryText"),
    pillUp: document.getElementById("pillUp"),
    pillSlow: document.getElementById("pillSlow"),
    pillDown: document.getElementById("pillDown"),
    pillAvgSpeed: document.getElementById("pillAvgSpeed"),
    pillUptime24h: document.getElementById("pillUptime24h"),
    compareWaterfallList: document.getElementById("compareWaterfallList"),
    sitesGrid: document.getElementById("sitesGrid"),
    monitorsEmptyState: document.getElementById("monitorsEmptyState"),
    incidentsTableBody: document.getElementById("incidentsTableBody"),
    alertsTableBody: document.getElementById("alertsTableBody"),
    searchInput: document.getElementById("searchInput"),
    statusFilter: document.getElementById("statusFilter"),
    monitorFilters: document.getElementById("monitorFilters"),
    detailPanel: document.getElementById("detailPanel"),
    detailTitle: document.getElementById("detailTitle"),
    detailSubtitle: document.getElementById("detailSubtitle"),
    detailDiagnosisBox: document.getElementById("detailDiagnosisBox"),
    detailWaterfallCards: document.getElementById("detailWaterfallCards"),
    detailMetricsGrid: document.getElementById("detailMetricsGrid"),
    detailChecksBody: document.getElementById("detailChecksBody"),
    detailHoursSelect: document.getElementById("detailHoursSelect"),
    detailCheckNowBtn: document.getElementById("detailCheckNowBtn"),
    detailReportLink: document.getElementById("detailReportLink"),
    detailExportLink: document.getElementById("detailExportLink"),
    detailCloseBtn: document.getElementById("detailCloseBtn"),
    latencyChartSvg: document.getElementById("latencyChartSvg"),
    chartLegend: document.getElementById("chartLegend"),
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
    loadDemoBtn: document.getElementById("loadDemoBtn"),
    closeModalBtn: document.getElementById("closeModalBtn"),
    cancelModalBtn: document.getElementById("cancelModalBtn"),
    howItWorksBtn: document.getElementById("howItWorksBtn"),
    guideModal: document.getElementById("guideModal"),
    closeGuideBtn: document.getElementById("closeGuideBtn"),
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

  function scoreColor(score) {
    if (score === null || score === undefined) return "var(--text-muted)";
    if (score >= 85) return "var(--up)";
    if (score >= 60) return "var(--degraded)";
    return "var(--down)";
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

  function renderHeroSummary(o) {
    const score = o.global_health_score;
    const circumference = 2 * Math.PI * 50; // 314.16
    els.globalHealthScore.textContent = score !== null && score !== undefined ? score : "--";
    const pct = score !== null && score !== undefined ? Math.max(0, Math.min(100, score)) / 100 : 0;
    els.healthRingFill.style.strokeDashoffset = (circumference * (1 - pct)).toFixed(2);
    els.healthRingFill.style.stroke = scoreColor(score);

    els.plainSummaryText.textContent = o.plain_summary || "";
    els.pillUp.textContent = `${o.up} Up`;
    els.pillSlow.textContent = `${o.degraded} Slow`;
    els.pillDown.textContent = `${o.down} Down`;
    els.pillAvgSpeed.textContent =
      o.avg_response_time_ms !== null ? `Avg: ${o.avg_response_time_ms} ms` : "Avg: --";
    els.pillUptime24h.textContent =
      o.overall_uptime_24h !== null ? `24h Uptime: ${o.overall_uptime_24h}%` : "24h Uptime: --";
  }

  function renderComparisonWaterfall(monitors) {
    const active = monitors.filter((m) => m.waterfall && m.waterfall.total_ms > 0);
    if (!active.length) {
      els.compareWaterfallList.innerHTML =
        '<div style="color:var(--text-muted);font-size:0.84rem;">Probe at least one website to see how DNS, TCP, TLS, and Server time compare side-by-side.</div>';
      return;
    }

    const maxTotal = Math.max(...active.map((m) => m.waterfall.total_ms), 1);
    els.compareWaterfallList.innerHTML = active
      .slice(0, 5)
      .map((m) => {
        const wf = m.waterfall;
        const scale = (val) => ((val / maxTotal) * 100).toFixed(2);
        return `
          <div class="compare-row" title="DNS ${wf.dns_ms}ms | TCP ${wf.connect_ms}ms | TLS ${wf.tls_ms}ms | Server ${wf.server_ms}ms">
            <div class="compare-name">${escapeHtml(m.name)}</div>
            <div class="wf-track">
              ${wf.dns_ms > 0 ? `<div class="wf-seg wf-dns" style="width:${scale(wf.dns_ms)}%"></div>` : ""}
              ${wf.connect_ms > 0 ? `<div class="wf-seg wf-tcp" style="width:${scale(wf.connect_ms)}%"></div>` : ""}
              ${wf.tls_ms > 0 ? `<div class="wf-seg wf-tls" style="width:${scale(wf.tls_ms)}%"></div>` : ""}
              ${wf.server_ms > 0 ? `<div class="wf-seg wf-server" style="width:${scale(wf.server_ms)}%"></div>` : ""}
            </div>
            <div class="compare-total">${Math.round(wf.total_ms)} ms</div>
          </div>
        `;
      })
      .join("");
  }

  function buildWaterfallTrack(wf) {
    if (!wf || !wf.total_ms) {
      return '<div class="wf-track"></div>';
    }
    const tot = wf.total_ms || 1;
    const pct = (v) => ((v / tot) * 100).toFixed(1);
    return `
      <div class="wf-track" title="DNS ${wf.dns_ms}ms · TCP ${wf.connect_ms}ms · TLS ${wf.tls_ms}ms · Server ${wf.server_ms}ms">
        ${wf.dns_ms > 0 ? `<div class="wf-seg wf-dns" style="width:${pct(wf.dns_ms)}%"></div>` : ""}
        ${wf.connect_ms > 0 ? `<div class="wf-seg wf-tcp" style="width:${pct(wf.connect_ms)}%"></div>` : ""}
        ${wf.tls_ms > 0 ? `<div class="wf-seg wf-tls" style="width:${pct(wf.tls_ms)}%"></div>` : ""}
        ${wf.server_ms > 0 ? `<div class="wf-seg wf-server" style="width:${pct(wf.server_ms)}%"></div>` : ""}
      </div>
    `;
  }

  async function loadOverview() {
    try {
      const data = await api("/api/overview");
      state.monitors = data.monitors || [];
      renderHeroSummary(data.overview);
      renderComparisonWaterfall(state.monitors);
      renderMonitors();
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
        !q || m.name.toLowerCase().includes(q) || m.url.toLowerCase().includes(q);
      const matchesStatus = filter === "all" || m.status === filter;
      return matchesText && matchesStatus;
    });

    if (state.monitors.length === 0) {
      els.sitesGrid.innerHTML = "";
      els.monitorsEmptyState.classList.remove("hidden");
      return;
    }

    els.monitorsEmptyState.classList.add("hidden");

    if (filtered.length === 0) {
      els.sitesGrid.innerHTML =
        '<div class="panel empty-state" style="grid-column:1/-1;">No websites match your search or status filter.</div>';
      return;
    }

    els.sitesGrid.innerHTML = filtered
      .map((m) => {
        const bars = (m.recent_bars || []).slice(-24);
        const padCount = Math.max(0, 24 - bars.length);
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

        const wf = m.waterfall || {};
        const sslText =
          m.ssl_days_remaining !== null && m.ssl_days_remaining !== undefined
            ? `${m.ssl_days_remaining}d left`
            : "No HTTPS";
        const uptimeText =
          m.uptime_24h !== null && m.uptime_24h !== undefined ? `${m.uptime_24h}%` : "--";
        const scoreVal =
          m.health_score !== null && m.health_score !== undefined ? m.health_score : "--";
        const selectedCls = state.selectedMonitorId === m.id ? "selected" : "";
        const pauseLabel = m.is_active ? "Pause" : "Resume";

        return `
          <article class="site-card ${selectedCls}" data-id="${m.id}">
            <div class="site-card-top">
              <div>
                <h3 class="site-title">${escapeHtml(m.name)}</h3>
                <div class="site-url">${escapeHtml(m.method)} · ${escapeHtml(m.url)}</div>
              </div>
              <div class="score-badge" style="color:${scoreColor(m.health_score)}">
                ${scoreVal}
                <small>Score</small>
              </div>
            </div>

            <div class="diagnosis-box">
              <div class="diagnosis-head">
                <span class="badge badge-${escapeHtml(m.status)}">
                  <span class="pulse-dot"></span>${escapeHtml(m.verdict_tag || m.status)}
                </span>
                <span style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(
                  formatTime(m.last_checked_at)
                )}</span>
              </div>
              <div>${escapeHtml(m.diagnosis || "")}</div>
            </div>

            <div>
              <div class="wf-mini-meta">
                <span>4-Stage Speed Journey</span>
                <span>DNS ${Math.round(wf.dns_ms || 0)} · TCP ${Math.round(
          wf.connect_ms || 0
        )} · TLS ${Math.round(wf.tls_ms || 0)} · Srv ${Math.round(wf.server_ms || 0)} ms</span>
              </div>
              ${buildWaterfallTrack(wf)}
            </div>

            <div class="site-card-stats">
              <div class="mini-stat"><span>Response</span><strong>${formatLatency(
                m.last_response_time_ms
              )}</strong></div>
              <div class="mini-stat"><span>24h Uptime</span><strong>${uptimeText}</strong></div>
              <div class="mini-stat"><span>SSL Cert</span><strong>${escapeHtml(
                sslText
              )}</strong></div>
            </div>

            ${barsHtml}

            <div class="site-card-actions" onclick="event.stopPropagation()">
              <div class="actions-group">
                <button class="btn btn-sm btn-soft" data-action="inspect" data-id="${m.id}" type="button">Inspect</button>
                <button class="btn btn-sm" data-action="check" data-id="${m.id}" type="button">Probe</button>
              </div>
              <div class="actions-group">
                <button class="btn btn-sm" data-action="toggle" data-id="${m.id}" type="button">${pauseLabel}</button>
                <button class="btn btn-sm" data-action="edit" data-id="${m.id}" type="button">Edit</button>
                <button class="btn btn-sm btn-danger" data-action="delete" data-id="${m.id}" type="button">Del</button>
              </div>
            </div>
          </article>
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
            <td><strong>${escapeHtml(i.monitor_name)}</strong><div class="site-url">${escapeHtml(i.monitor_url)}</div></td>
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
    renderMonitors();
    try {
      const data = await api(`/api/monitors/${monitorId}?hours=${state.detailHours}&limit=200`);
      const m = data.monitor;
      const met = data.metrics;
      const health = data.health || {};
      const wf = health.waterfall || {};
      const checks = data.checks || [];

      els.detailPanel.classList.remove("hidden");
      els.detailTitle.textContent = `${m.name} — Deep-Dive (${m.status.toUpperCase()})`;
      const sslInfo =
        m.ssl_days_remaining !== null && m.ssl_days_remaining !== undefined
          ? ` · SSL: ${m.ssl_days_remaining}d left (${m.ssl_issuer || "Unknown Issuer"})`
          : "";
      els.detailSubtitle.textContent = `${m.method} ${m.url} · Check every ${m.interval_seconds}s · Slow threshold ${m.degraded_threshold_ms} ms${sslInfo}`;

      els.detailReportLink.href = `/monitors/${m.id}/report?hours=${state.detailHours}`;
      els.detailExportLink.href = `/api/monitors/${m.id}/export`;

      els.detailDiagnosisBox.innerHTML = `
        <div class="diagnosis-head">
          <strong>Plain-English Verdict: ${escapeHtml(health.verdict_tag || m.status)}</strong>
          <span>Health Score: <b style="color:${scoreColor(health.health_score)}">${
        health.health_score ?? "--"
      }/100</b></span>
        </div>
        <div>${escapeHtml(health.diagnosis || "")}</div>
      `;

      els.detailWaterfallCards.innerHTML = `
        <div class="wf-stage-card dns">
          <div class="stage-name">1. DNS Lookup</div>
          <div class="stage-val">${formatLatency(wf.dns_ms)}</div>
          <div class="stage-desc">Domain name to IP address</div>
        </div>
        <div class="wf-stage-card tcp">
          <div class="stage-name">2. TCP Connect</div>
          <div class="stage-val">${formatLatency(wf.connect_ms)}</div>
          <div class="stage-desc">Network socket handshake</div>
        </div>
        <div class="wf-stage-card tls">
          <div class="stage-name">3. TLS / SSL</div>
          <div class="stage-val">${formatLatency(wf.tls_ms)}</div>
          <div class="stage-desc">Encrypted certificate check</div>
        </div>
        <div class="wf-stage-card server">
          <div class="stage-name">4. Server Processing</div>
          <div class="stage-val">${formatLatency(wf.server_ms)}</div>
          <div class="stage-desc">Backend response &amp; transfer</div>
        </div>
      `;

      const metricCards = [
        ["Uptime", met.uptime_pct !== null ? `${met.uptime_pct}%` : "--"],
        ["Apdex Score", met.apdex_score !== null ? met.apdex_score : "--"],
        ["Avg Latency", formatLatency(met.avg_ms)],
        ["P50 (Median)", formatLatency(met.p50_ms)],
        ["P95 Latency", formatLatency(met.p95_ms)],
        ["P99 Latency", formatLatency(met.p99_ms)],
        ["MTTR", met.mttr_seconds !== null ? `${met.mttr_seconds}s` : "--"],
        ["Checks", met.total_checks],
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
              <td style="font-size:0.78rem;color:var(--text-muted);">${escapeHtml(c.error_message || "Healthy response")}</td>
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
        '<text x="400" y="110" text-anchor="middle" fill="#64748b" font-size="14">No latency samples yet. Click "Probe Now" to collect one.</text>';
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
          <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="rgba(100,116,139,0.18)" stroke-width="1" />
          <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="10">${label}</text>
        `;
      })
      .join("");

    const dots = points
      .map((p) => {
        const color =
          p.c.status === "down"
            ? "#dc2626"
            : p.c.status === "degraded"
            ? "#d97706"
            : "#4f46e5";
        return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.6" fill="${color}">
          <title>${escapeHtml(p.c.checked_at)} · ${Math.round(p.c.response_time_ms)} ms (${escapeHtml(p.c.status)})</title>
        </circle>`;
      })
      .join("");

    svg.innerHTML = `
      <defs>
        <linearGradient id="latGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#4f46e5" stop-opacity="0.28" />
          <stop offset="100%" stop-color="#4f46e5" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      ${gridLines}
      <line x1="${padL}" y1="${threshY}" x2="${w - padR}" y2="${threshY}" stroke="#d97706" stroke-dasharray="5,4" stroke-width="1.4" />
      <text x="${w - padR}" y="${Math.max(12, threshY - 5)}" text-anchor="end" fill="#d97706" font-size="10">Slow Threshold: ${thresholdMs} ms</text>
      <polygon points="${areaPoints}" fill="url(#latGrad)" />
      <polyline fill="none" stroke="#4f46e5" stroke-width="2.4" points="${polyPoints}" />
      ${dots}
    `;

    els.chartLegend.textContent = `${ordered.length} probes · Peak ${Math.round(Math.max(...values))} ms`;
  }

  function openModal(monitor = null) {
    els.formError.textContent = "";
    if (monitor) {
      els.modalTitle.textContent = "Edit Website Monitor";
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
      els.modalTitle.textContent = "Add Website to Observatory";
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

  els.sitesGrid.addEventListener("click", async (e) => {
    const actionBtn = e.target.closest("button[data-action]");
    if (actionBtn) {
      const id = Number(actionBtn.dataset.id);
      const action = actionBtn.dataset.action;
      const mon = state.monitors.find((x) => x.id === id);

      if (action === "inspect") {
        loadMonitorDetail(id, true);
      } else if (action === "check") {
        actionBtn.disabled = true;
        actionBtn.textContent = "...";
        try {
          await api(`/api/monitors/${id}/check`, { method: "POST" });
          showToast(`Probed ${mon ? mon.name : "website"}`);
          await loadOverview();
        } catch (err) {
          showToast(err.message);
        } finally {
          actionBtn.disabled = false;
          actionBtn.textContent = "Probe";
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
        if (!confirm(`Delete "${mon.name}" and all its history?`)) return;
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

    const card = e.target.closest("article.site-card");
    if (card) {
      loadMonitorDetail(Number(card.dataset.id), true);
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
    renderMonitors();
  });

  els.addMonitorBtn.addEventListener("click", () => openModal());
  els.emptyAddBtn.addEventListener("click", () => openModal());
  els.closeModalBtn.addEventListener("click", closeModal);
  els.cancelModalBtn.addEventListener("click", closeModal);

  els.howItWorksBtn.addEventListener("click", () => els.guideModal.classList.add("open"));
  els.closeGuideBtn.addEventListener("click", () => els.guideModal.classList.remove("open"));

  els.loadDemoBtn.addEventListener("click", async () => {
    els.loadDemoBtn.disabled = true;
    els.loadDemoBtn.textContent = "Probing 3 Demo Sites...";
    const demos = [
      { name: "Example.com", url: "https://example.com", keyword: "Example Domain", degraded_threshold_ms: 1500 },
      { name: "Python.org", url: "https://www.python.org", keyword: "Python", degraded_threshold_ms: 1500 },
      { name: "GitHub Status", url: "https://www.githubstatus.com", keyword: "GitHub", degraded_threshold_ms: 1500 },
    ];
    try {
      for (const item of demos) {
        await api("/api/monitors", { method: "POST", body: JSON.stringify(item) });
      }
      showToast("Loaded 3 demo websites");
      await loadOverview();
    } catch (err) {
      showToast(err.message);
    } finally {
      els.loadDemoBtn.disabled = false;
      els.loadDemoBtn.textContent = "Load 3 Demo Sites";
    }
  });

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
    els.saveMonitorBtn.textContent = "Probing...";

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
        showToast("Website added & probed");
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
      els.saveMonitorBtn.textContent = "Save & Probe";
    }
  });

  els.checkAllBtn.addEventListener("click", async () => {
    els.checkAllBtn.disabled = true;
    els.checkAllBtn.textContent = "Probing...";
    try {
      const res = await api("/api/monitors/check-all", { method: "POST" });
      showToast(`Probed ${res.checked_count} active website(s)`);
      await loadOverview();
    } catch (err) {
      showToast(err.message);
    } finally {
      els.checkAllBtn.disabled = false;
      els.checkAllBtn.textContent = "Probe All";
    }
  });

  // Theme persistence (light studio default, dark optional)
  const savedTheme = localStorage.getItem("nb_theme") || "light";
  if (savedTheme === "dark") {
    document.documentElement.setAttribute("data-theme", "dark");
  }
  els.themeToggleBtn.addEventListener("click", () => {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const next = isDark ? "light" : "dark";
    if (next === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    localStorage.setItem("nb_theme", next);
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

  loadOverview();
  setupAutoRefresh();
})();
