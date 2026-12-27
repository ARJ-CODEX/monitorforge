'use strict';
const $ = id => document.getElementById(id);
const api = window.monitorForge;
let settings = null, timer = null, paused = false, busy = false, refreshQueued = false;
let history = [], lastSnap = null, procRows = [], procEngine = '', procTruncated = false;
let historyRange = 'live', rangePoints = [], rangeMeta = null, rangeFetchAt = 0;
const procSeries = new Map(); // pid|comm -> [{at,cpu,mem}] last hour, bounded
let topConsumersAt = 0;
let sortKey = 'cpu', sortDir = -1, selectedPid = null, pendingKill = null;
let currentView = 'overview';
/* CSP style-src 'self' blocks inline style attributes, so bar widths are
   carried in data-pct and applied through CSSOM as a custom property. */
function paintBar(el) {
  const v = Math.min(100, Math.max(0, Number(el.dataset.pct) || 0));
  el.style.setProperty('--pct', `${v}%`);
}
/* Only bars inside added nodes (or whose data-pct changed) are painted,
   batched into one animation frame: observing the whole document and
   repainting every bar on every mutation made the monitor itself heavy. */
const pendingBars = new Set();
let barFrame = 0;
function queueBars(root) {
  if (root.nodeType !== 1) return;
  if (root.matches && root.matches('[data-pct]')) pendingBars.add(root);
  if (root.querySelectorAll) root.querySelectorAll('[data-pct]').forEach(el => pendingBars.add(el));
  if (!barFrame) barFrame = requestAnimationFrame(() => {
    barFrame = 0;
    for (const el of pendingBars) if (el.isConnected) paintBar(el);
    pendingBars.clear();
  });
}
new MutationObserver(mutations => {
  for (const m of mutations) {
    if (m.type === 'attributes') queueBars(m.target);
    else m.addedNodes.forEach(queueBars);
  }
}).observe(document.documentElement,
  { childList: true, subtree: true, attributes: true, attributeFilter: ['data-pct'] });

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  const u = ['B','KB','MB','GB','TB','PB']; let v = n, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
}
const fmtRate = n => fmtBytes(n) + '/s';
const fmtRateOr = n => n == null ? 'unavailable' : fmtRate(n);
function fmtUptime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m` : `${m}m`;
}
let toastTimer = null;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}

/* Navigation */
function showView(name) {
  currentView = name;
  document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'view-' + name; });
  document.querySelectorAll('.nav-item').forEach(b =>
    b.classList.toggle('active', b.dataset.view === name));
  closeDrawer();
  if (name === 'overview') { loadRange(); drawCharts(); }
  if (name === 'processes') loadTopConsumers(true);
}
function openDrawer() {
  $('drawer').hidden = false; $('scrim').hidden = false;
  $('hamburger').setAttribute('aria-expanded', 'true');
  const active = document.querySelector('.nav-item.active') || document.querySelector('.nav-item');
  if (active) active.focus();
}
function closeDrawer() {
  const hadFocus = $('drawer').contains(document.activeElement);
  $('drawer').hidden = true; $('scrim').hidden = true;
  $('hamburger').setAttribute('aria-expanded', 'false');
  if (hadFocus) $('hamburger').focus({ preventScroll: true });
}
$('hamburger').addEventListener('click', () => $('drawer').hidden ? openDrawer() : closeDrawer());
$('scrim').addEventListener('click', closeDrawer);
document.querySelectorAll('.nav-item').forEach(b =>
  b.addEventListener('click', () => showView(b.dataset.view)));
document.querySelectorAll('[data-goto]').forEach(b =>
  b.addEventListener('click', () => showView(b.dataset.goto)));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeDrawer(); closeModal(); }
});

/* Overview */
function card(label, value, sub, percent, invert) {
  const hot = invert ? percent < 50 : percent >= 90;
  const bar = percent == null ? '' :
    `<div class="bar${hot ? ' hot' : ''}"><i data-pct="${Math.min(100, Math.max(0, percent))}"></i></div>`;
  return `<div class="card"><div class="label">${esc(label)}</div><div class="value">${esc(value)}</div>
    <div class="sub">${esc(sub)}</div>${bar}</div>`;
}
function renderSnap(s) {
  lastSnap = s;
  $('subtitle').textContent = `${s.hostname} · ${s.osName}`;
  $('engineNote').textContent = s.scanner === 'rust' ? 'Rust process scanner active' : 'JavaScript fallback scanner';
  $('statCards').innerHTML = [
    card('CPU', s.cpuPercent == null ? 'unavailable' : s.cpuPercent + '%',
      s.cpuPercent == null ? 'CPU counters could not be read'
        : `${s.coresCount} cores · load ${s.load.map(x => x.toFixed(2)).join(' ')}`, s.cpuPercent),
    card('Memory', s.memPercent == null ? 'unavailable' : s.memPercent + '%',
      s.memPercent == null ? 'memory counters could not be read'
        : `${fmtBytes(s.memUsed)} of ${fmtBytes(s.memTotal)}`, s.memPercent),
    card('Disk /', s.diskPercent == null ? 'unavailable' : s.diskPercent + '%',
      s.diskPercent == null ? 'root filesystem could not be read' : 'root filesystem', s.diskPercent),
    card('Network', s.rxRate == null || s.txRate == null ? 'unavailable'
        : fmtRate(s.rxRate + s.txRate),
      `↓ ${fmtRateOr(s.rxRate)}  ↑ ${fmtRateOr(s.txRate)}`, null),
    card('Health', s.health == null ? 'unavailable' : String(s.health),
      s.health == null ? 'needs CPU and memory readings' : 'composite score / 100', s.health, true),
    card('Uptime', fmtUptime(s.uptimeSec),
      [s.tempC != null ? s.tempC + ' °C' : 'no temp sensor',
       s.batteryPercent != null ? `battery ${s.batteryPercent}%${s.charging ? ' charging' : ''}` : 'battery unavailable'].join(' · '), null),
  ].join('');
  $('cores').innerHTML = (s.cores || []).map(c =>
    `<div class="core-row"><span>${esc(c.name)}</span>
     ${c.percent == null ? '<span class="muted">unavailable</span>'
       : `<div class="bar${c.percent >= 90 ? ' hot' : ''}"><i data-pct="${c.percent}"></i></div>
     <span>${c.percent}%</span>`}</div>`).join('') || '<p class="muted">Per-core data unavailable.</p>';
  $('sysLine').textContent =
    `${s.cpuModel} · kernel ${s.kernel} · ${s.arch} · ` +
    (s.swapUsed == null || s.swapTotal == null ? 'swap unavailable'
      : `swap ${fmtBytes(s.swapUsed)} of ${fmtBytes(s.swapTotal)}`) +
    ' · ' + (s.memCached == null ? 'cached unavailable'
      : `cached ${fmtBytes(s.memCached)}`) + ` · user ${s.user}`;
  renderDisks(s); renderAlerts(s);
  if ([s.cpuPercent, s.memPercent, s.rxRate, s.txRate].every(v => v != null)) {
    history.push({ at: s.at, cpu: s.cpuPercent, mem: s.memPercent, rx: s.rxRate, tx: s.txRate });
    if (history.length > 300) history = history.slice(-300);
  }
  if (currentView === 'overview') { if (historyRange !== 'live') loadRange(); else drawCharts(); }
}
function renderDisks(s) {
  $('diskList').innerHTML = (s.disks || []).map(d =>
    `<div class="list-row"><div class="grow"><strong>${esc(d.mount)}</strong>
     <div class="muted small">${esc(d.filesystem)} · ${fmtBytes(d.used)} used · ${fmtBytes(d.avail)} available of ${fmtBytes(d.total)}</div>
     <div class="bar${d.percent >= 90 ? ' hot' : ''}"><i data-pct="${d.percent}"></i></div></div>
     <strong>${d.percent}%</strong></div>`).join('') || '<p class="muted">No filesystems reported.</p>';
  $('netList').innerHTML = (s.nets || []).map(n =>
    `<div class="list-row"><div class="grow"><strong>${esc(n.iface)}</strong>
     <div class="muted small">↓ ${fmtRateOr(n.rxRate)} · ↑ ${fmtRateOr(n.txRate)} · errors ${n.rxErrors + n.txErrors} · dropped ${n.rxDropped + n.txDropped}</div></div>
     <span class="muted">total ↓ ${fmtBytes(n.rxBytes)} · ↑ ${fmtBytes(n.txBytes)}</span></div>`).join('')
    || '<p class="muted">No network interfaces reported.</p>';
  const gpu = s.gpu || [];
  $('gpuList').innerHTML = gpu.length ? gpu.map(g =>
    `<div class="list-row"><div class="grow"><strong class="bidi" dir="auto">${esc(g.name)}</strong>
     <div class="muted small">${g.available
       ? [g.busyPercent != null ? `busy ${g.busyPercent}%` : null,
          g.vramTotal != null ? (g.vramUsed != null ? `video memory ${fmtBytes(g.vramUsed)} of ${fmtBytes(g.vramTotal)}` : `video memory ${fmtBytes(g.vramTotal)} total, used unavailable`) : null]
         .filter(Boolean).join(' · ')
       : 'Utilisation unavailable: this graphics device does not expose it to MonitorForge.'}</div>
     ${g.busyPercent != null ? `<div class="bar${g.busyPercent >= 90 ? ' hot' : ''}"><i data-pct="${g.busyPercent}"></i></div>` : ''}
     </div>${g.busyPercent != null ? `<strong>${g.busyPercent}%</strong>` : ''}</div>`).join('')
    : '<p class="muted">No graphics device reported by this system. Utilisation is unavailable, not estimated.</p>';
  const blocks = s.blockDevices || [];
  $('smartList').innerHTML = blocks.length ? blocks.map(d =>
    `<div class="list-row"><div class="grow"><strong class="bidi" dir="auto">${esc(d.model || d.name)}</strong>
     <div class="muted small">${esc(d.name)}${d.sizeBytes ? ' · ' + fmtBytes(d.sizeBytes) : ''}${d.rotational === true ? ' · spinning disk' : d.rotational === false ? ' · solid-state' : ''} · SMART health unavailable without administrator rights</div></div></div>`).join('')
    : '<p class="muted">No physical drives reported. SMART health is unavailable without administrator rights.</p>';
}
function renderAlerts(s) {
  const log = s.alertLog || [];
  $('alertHistory').innerHTML = log.length ? log.map(a =>
    `<div class="alert-row"><strong>${esc(a.label)}</strong> — ${esc(a.message)}
     <div class="muted small">${esc(new Date(a.at).toLocaleString())}</div></div>`).join('')
    : '<p class="muted">No alerts yet.</p>';
  if (s.newAlerts && s.newAlerts.length) toast(s.newAlerts[0].message);
}
function activeSeries() { return historyRange === 'live' ? history : rangePoints; }
/* X is real time (point timestamps), not point index, and long gaps
   break the line: missing time must not compress into a false slope. */
function drawLine(ctx, points, key, max, color, w, h, t0, t1) {
  if (points.length < 2) return;
  ctx.strokeStyle = color; ctx.lineWidth = 2;
  const gaps = [];
  for (let i = 1; i < points.length; i++) gaps.push(Math.max(0, points[i].at - points[i - 1].at));
  const sorted = gaps.filter(g => g > 0).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const breakGap = median ? median * 3 : Infinity;
  ctx.beginPath();
  points.forEach((p, i) => {
    const x = t1 > t0 ? 4 + (p.at - t0) / (t1 - t0) * (w - 8) : 4;
    const y = h - 6 - Math.min(1, (p[key] || 0) / max) * (h - 16);
    if (i === 0 || gaps[i - 1] > breakGap) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
}
function drawCharts() {
  const points = activeSeries();
  const t0 = points.length ? points[0].at : 0;
  const t1 = points.length ? points[points.length - 1].at : 0;
  const netPeak = Math.max(1024,
    ...points.map(h => Math.max(h.rxMax ?? h.rx, h.txMax ?? h.tx)));
  for (const [id, keys, max, note] of [
    ['chartCpu', ['cpu', 'mem'], 100, 'chartNote'],
    ['chartNet', ['rx', 'tx'], netPeak, 'netNote'],
  ]) {
    const c = $(id); if (!c || !c.clientWidth) continue;
    const dpr = window.devicePixelRatio || 1;
    c.width = c.clientWidth * dpr; c.height = (id === 'chartCpu' ? 150 : 110) * dpr;
    const ctx = c.getContext('2d'); ctx.scale(dpr, dpr);
    const w = c.clientWidth, h = id === 'chartCpu' ? 150 : 110;
    ctx.strokeStyle = '#2c2c34'; ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(0, h * i / 4); ctx.lineTo(w, h * i / 4); ctx.stroke(); }
    drawLine(ctx, points, keys[0], max, '#e8b33c', w, h, t0, t1);
    drawLine(ctx, points, keys[1], max, '#ff4d55', w, h, t0, t1);
    const span = points.length > 1
      ? ` · ${new Date(t0).toLocaleString()} to ${new Date(t1).toLocaleString()} (local time)` : '';
    $(note).textContent = points.length < 2
      ? (historyRange === 'live' ? 'collecting samples…' : 'not enough saved history yet')
      : id === 'chartNet' ? `peak scale ${fmtRate(max)} · ${points.length} points${span}`
      : `${points.length} points${span}`;
  }
}
const RANGE_LABEL = { live: 'Live', '1h': 'Last hour', '24h': 'Last 24 hours',
  '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', '1y': 'Last year' };
async function loadRange(force = false) {
  if (historyRange === 'live') {
    rangePoints = []; rangeMeta = null;
    $('historyStats').textContent =
      'Live samples from this session. Longer ranges are saved on this device and survive restart: minute detail for 24 hours, hourly for 14 days, daily for a year.';
    drawCharts(); return;
  }
  if (!force && Date.now() - rangeFetchAt < 30000) { drawCharts(); return; }
  rangeFetchAt = Date.now();
  try {
    const res = await api.historyRange(historyRange);
    if (!res.ok) throw new Error(res.error || 'history unavailable');
    rangePoints = res.points || []; rangeMeta = res;
    const fmtWhen = at => new Date(at).toLocaleString();
    $('historyStats').textContent = res.samples
      ? `${RANGE_LABEL[historyRange]} (${res.tier} averages, peaks kept): ` +
        `CPU average ${res.avgCpu}%, peak ${res.peakCpu}% · memory average ${res.avgMem}%, ` +
        `peak ${res.peakMem}% · network peak ↓ ${fmtRate(res.peakRx || 0)} ↑ ${fmtRate(res.peakTx || 0)} · ${res.samples} samples from ${fmtWhen(res.from)} to ${fmtWhen(res.to)} ` +
        `(local time).${res.notice ? ' ' + res.notice : ''}`
      : `No saved history in this range yet. Keep MonitorForge running and it will fill in; ` +
        `history is stored only on this device.${res.notice ? ' ' + res.notice : ''}`;
  } catch (e) {
    rangePoints = [];
    $('historyStats').textContent = 'Saved history could not be loaded: ' + (e.message || e);
  }
  drawCharts();
}
$('historyRange').addEventListener('change', e => {
  historyRange = e.target.value; rangeFetchAt = 0; loadRange(true);
});
async function loadTopConsumers(force = false) {
  if (!force && Date.now() - topConsumersAt < 30000) return;
  topConsumersAt = Date.now();
  try {
    const res = await api.topConsumers();
    const rows = (res && res.consumers) || [];
    $('topConsumers').innerHTML = rows.length ? rows.map((c, i) =>
      `<div class="consumer-row"><div class="grow"><strong>${i + 1}. <span class="bidi" dir="auto">${esc(c.comm)}</span></strong>
       <div class="muted small">peak memory ${fmtBytes(c.peakRss)} · seen in ${c.minutesSeen} of ${res.minutes} minutes · ${res.samples} samples</div></div>
       <strong>${c.avgCpu}% avg CPU</strong></div>`).join('')
      : '<p class="muted">No process samples in the last hour yet. They are saved on this device as MonitorForge runs.</p>';
  } catch (e) {
    $('topConsumers').innerHTML =
      `<p class="muted">Top consumers could not be loaded: ${esc(e.message || e)}</p>`;
  }
}
/* Per-process sparkline series: only the heaviest processes plus the
   selected one are tracked, capped in count and age, so the monitor
   itself stays light on low-end hardware. */
function recordProcSeries() {
  const now = Date.now();
  const ranked = procRows.slice().sort((a, b) =>
    ((b.cpuPercent ?? -1) - (a.cpuPercent ?? -1)) || (b.rss - a.rss)).slice(0, 40);
  const keep = new Set(ranked.map(r => r.pid + '|' + r.comm + '|' + (r.startTicks || 0)));
  if (selectedPid != null) {
    const sel = procRows.find(r => r.pid === selectedPid);
    if (sel) keep.add(sel.pid + '|' + sel.comm + '|' + (sel.startTicks || 0));
  }
  for (const r of procRows) {
    const key = r.pid + '|' + r.comm + '|' + (r.startTicks || 0);
    if (!keep.has(key) || r.cpuPercent == null) continue;
    let series = procSeries.get(key);
    if (!series) { series = []; procSeries.set(key, series); }
    series.push({ at: now, cpu: r.cpuPercent, mem: r.memPercent, rss: r.rss });
    while (series.length && (series.length > 900 || series[0].at < now - 3600e3))
      series.shift();
  }
  for (const [key, series] of procSeries) {
    const pid = Number(key.split('|')[0]);
    if ((!series.length || series[series.length - 1].at < now - 3600e3) &&
        pid !== selectedPid) procSeries.delete(key);
  }
  while (procSeries.size > 64) {
    const oldest = procSeries.keys().next().value;
    if (Number(oldest.split('|')[0]) === selectedPid) break;
    procSeries.delete(oldest);
  }
}
function drawSpark(canvas, values, max, color) {
  if (!canvas || !canvas.clientWidth) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = canvas.clientWidth * dpr; canvas.height = 64 * dpr;
  const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
  const w = canvas.clientWidth, h = 64;
  ctx.strokeStyle = '#2c2c34'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  if (values.length < 2) return;
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
  values.forEach((v, i) => {
    const x = i / (values.length - 1) * (w - 8) + 4;
    const y = h - 5 - Math.min(1, v / max) * (h - 12);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.stroke();
}

/* Processes */
const STATE = { R: 'Running', S: 'Sleeping', D: 'Disk wait', Z: 'Zombie', T: 'Stopped', I: 'Idle', X: 'Dead' };
function visibleProcs() {
  const q = $('procSearch').value.trim().toLowerCase();
  let rows = procRows.filter(r => (!$('mineOnly').checked || r.mine) &&
    (!q || r.comm.toLowerCase().includes(q) || (r.cmdline || '').toLowerCase().includes(q) || String(r.pid) === q));
  const k = { cpu: 'cpuPercent', memory: 'rss', pid: 'pid', name: 'comm', threads: 'threads' }[sortKey];
  rows = rows.slice().sort((a, b) => {
    const c = typeof a[k] === 'string' ? a[k].localeCompare(b[k]) : a[k] - b[k];
    return c * sortDir || a.pid - b.pid;
  });
  return rows;
}
/* Periodic rerenders must not destroy keyboard focus: capture the focused
   row/button identity before rebuilding and restore it afterwards. */
function captureFocus(container) {
  const a = document.activeElement;
  if (!a || !container.contains(a)) return null;
  if (a.dataset && a.dataset.pid) return { sel: `tr[data-pid="${a.dataset.pid}"]` };
  if (a.id) return { sel: '#' + a.id };
  return null;
}
function restoreFocus(container, saved) {
  if (!saved) return;
  const next = container.querySelector(saved.sel);
  if (next) next.focus({ preventScroll: true });
}
function renderProcs() {
  const savedFocus = captureFocus($('procBody'));
  const rows = visibleProcs();
  $('procCount').textContent = `${rows.length} of ${procRows.length} processes · ${procEngine} scanner` +
    (procTruncated ? ' · list truncated at 8192 processes' : '') +
    (rows.length > 300 ? ' · showing first 300' : '');
  $('procBody').innerHTML = rows.slice(0, 300).map(r =>
    `<tr data-pid="${r.pid}" tabindex="0" class="${r.pid === selectedPid ? 'selected' : ''}"
       aria-label="Process ${esc(r.comm)} PID ${r.pid}">
     <td class="name"><strong class="bidi" dir="auto">${esc(r.comm)}</strong><div class="muted small bidi" dir="auto">${esc((r.cmdline || '').slice(0, 110))}</div></td>
     <td>${r.pid}</td><td>${r.cpuPercent == null ? 'unavailable' : r.cpuPercent + '%'}</td>
     <td>${fmtBytes(r.rss)}<div class="muted small">${r.memPercent}%</div></td>
     <td>${esc(STATE[r.state] || r.state)}</td><td>${r.threads}</td>
     <td><span class="pill${r.mine ? ' mine' : ''}">${r.mine ? 'You' : 'uid ' + (r.uid == null ? '?' : r.uid)}</span></td></tr>`).join('')
    || '<tr><td colspan="7" class="muted">No processes match.</td></tr>';
  $('procBody').querySelectorAll('tr[data-pid]').forEach(tr => {
    const pick = () => selectProc(Number(tr.dataset.pid));
    tr.addEventListener('click', pick);
    tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  });
  const top = procRows.slice(0, 6);
  $('topProcs').innerHTML = top.map(r =>
    `<div class="list-row"><div class="grow"><strong class="bidi" dir="auto">${esc(r.comm)}</strong>
     <span class="muted small">PID ${r.pid} · ${fmtBytes(r.rss)}</span></div><strong>${r.cpuPercent == null ? 'unavailable' : r.cpuPercent + '%'}</strong></div>`).join('')
    || '<p class="muted">No process data yet.</p>';
  restoreFocus($('procBody'), savedFocus);
  recordProcSeries();
  if (currentView === 'processes') loadTopConsumers();
  if (selectedPid != null) renderDetail();
}
function selectProc(pid) { selectedPid = pid; renderProcs(); }
function renderDetail() {
  const r = procRows.find(x => x.pid === selectedPid);
  const el = $('procDetail');
  if (!r) { el.hidden = true; delete el.dataset.sig; return; }
  el.hidden = false;
  const savedFocus = captureFocus(el);
  const series = procSeries.get(r.pid + '|' + r.comm + '|' + (r.startTicks || 0)) || [];
  const peakCpu = series.length ? Math.max(...series.map(x => x.cpu)) : r.cpuPercent;
  const peakRss = series.length ? Math.max(...series.map(x => x.rss)) : r.rss;
  const html = `<h2><span class="bidi" dir="auto">${esc(r.comm)}</span> <span class="muted">PID ${r.pid}</span></h2>
    <p class="muted overflow-any bidi" dir="auto">${esc(r.cmdline || '(no command line)')}</p>
    <div class="spark-wrap">
      <div><h3>CPU — last hour (${series.length} samples, peak ${peakCpu == null ? 'unavailable' : peakCpu + '%'})</h3>
        <canvas class="spark" id="sparkCpu" role="img" aria-label="CPU sparkline for ${esc(r.comm)}, peak ${peakCpu == null ? 'unavailable' : peakCpu + ' percent'}"></canvas></div>
      <div><h3>Memory — last hour (peak ${fmtBytes(peakRss)})</h3>
        <canvas class="spark" id="sparkMem" role="img" aria-label="Memory sparkline for ${esc(r.comm)}, peak ${fmtBytes(peakRss)}"></canvas></div>
    </div>
    ${series.length < 2 ? '<p class="muted small">Sparkline collecting samples for this process…</p>' : ''}
    <p>State: ${esc(STATE[r.state] || r.state)} · Parent PID: ${r.ppid} · Threads: ${r.threads} ·
       CPU: ${r.cpuPercent == null ? 'unavailable' : r.cpuPercent + '%'} · Memory: ${fmtBytes(r.rss)} (${r.memPercent}%) ·
       Owner: ${r.mine ? 'you' : 'uid ' + (r.uid == null ? 'unknown' : r.uid)}</p>
    <div class="row-gap wrap">
      <button class="btn danger" id="killTerm">End process (SIGTERM)…</button>
      <button class="btn ghost" id="killKill">Force end (SIGKILL)…</button>
      <button class="btn ghost" id="detailClose">Close</button>
    </div>
    <p class="muted small">Both actions open a confirmation dialog. Nothing is sent until you confirm there.</p>`;
  if (el.dataset.sig === html) return; // unchanged: keep DOM, focus and clicks
  el.dataset.sig = html;
  el.innerHTML = html;
  drawSpark($('sparkCpu'), series.map(x => x.cpu),
    Math.max(100, peakCpu || 0), '#e8b33c');
  drawSpark($('sparkMem'), series.map(x => x.mem), 100, '#ff4d55');
  restoreFocus(el, savedFocus);
  $('killTerm').addEventListener('click', () => askKill(r, 'SIGTERM'));
  $('killKill').addEventListener('click', () => askKill(r, 'SIGKILL'));
  $('detailClose').addEventListener('click', () => { selectedPid = null; el.hidden = true; delete el.dataset.sig; renderProcs(); });
}
function askKill(r, signal) {
  pendingKill = { pid: r.pid, signal, comm: r.comm, startTicks: r.startTicks || 0 };
  $('modalTitle').textContent = signal === 'SIGKILL' ? 'Force end process?' : 'End process?';
  $('modalBody').textContent =
    `${signal} will be sent to "${r.comm}" (PID ${r.pid}). ` +
    (signal === 'SIGKILL'
      ? 'The process cannot clean up; unsaved data in that program may be lost.'
      : 'The process is asked to exit and may prompt to save work.') +
    (r.mine ? '' : ' This process belongs to another user and will likely be refused.');
  $('modalCheck').checked = false;
  $('modalConfirm').disabled = true;
  $('modalConfirm').textContent = signal === 'SIGKILL' ? 'Force end' : 'End process';
  $('modalWrap').hidden = false;
  $('modalCancel').focus();
}
function closeModal() {
  const wasOpen = !$('modalWrap').hidden;
  $('modalWrap').hidden = true; pendingKill = null;
  if (wasOpen) { const b = $('killTerm'); if (b) b.focus({ preventScroll: true }); }
}
$('modalCheck').addEventListener('change', e => { $('modalConfirm').disabled = !e.target.checked; });
$('modalCancel').addEventListener('click', closeModal);
$('modalWrap').addEventListener('click', e => { if (e.target === $('modalWrap')) closeModal(); });
$('modalConfirm').addEventListener('click', async () => {
  if (!pendingKill || !$('modalCheck').checked) return;
  const { pid, signal, comm, startTicks } = pendingKill;
  closeModal();
  try {
    const res = await api.kill(pid, signal, true, comm, startTicks);
    toast(res.ok ? `${signal} sent to ${comm} (PID ${pid}).` : res.error);
  } catch (e) { toast('Could not send signal: ' + (e.message || e)); }
  setTimeout(() => refresh(true), 600);
});
$('procSearch').addEventListener('input', renderProcs);
$('mineOnly').addEventListener('change', renderProcs);
document.querySelectorAll('.th-btn').forEach(b => b.addEventListener('click', () => {
  if (sortKey === b.dataset.sort) sortDir = -sortDir;
  else { sortKey = b.dataset.sort; sortDir = b.dataset.sort === 'name' ? 1 : -1; }
  renderProcs();
}));
$('refreshProcs').addEventListener('click', refresh);

/* Thresholds + settings */
const THRESHOLDS = [
  ['cpu', 'CPU usage', '%'], ['memory', 'Memory usage', '%'], ['disk', 'Root disk usage', '%'],
  ['temperature', 'Temperature', '°C'], ['swap', 'Swap usage', '%'],
];
function renderThresholds() {
  $('thresholds').innerHTML = THRESHOLDS.map(([k, label, unit]) =>
    `<div class="threshold-row"><span>${label}</span>
     <label>${esc(unit)} <input type="number" id="th-${k}" value="${settings.thresholds[k]}"
       min="${k === 'temperature' ? 40 : 1}" max="${k === 'temperature' ? 120 : 100}" aria-label="${label} threshold"></label>
     <label class="check"><input type="checkbox" id="th-on-${k}" ${settings.alertsEnabled[k] ? 'checked' : ''}> Enabled</label>
     </div>`).join('');
}
async function persist(msgEl) {
  try {
    settings = await api.settingsSet(settings);
  } catch (e) {
    // Save failed (e.g. storage full): restore the last saved settings so
    // the dirty check stays honest, keep the user's edits on screen, and
    // say so. Never report success for a write that did not land.
    try { settings = await api.settingsGet(); } catch { /* keep local copy */ }
    applySettings();
    toast('Could not save: ' + (e.message || e) + ' Your edits are still on screen.');
    return false;
  }
  applySettings();
  if (msgEl) { $(msgEl).textContent = ' Saved.'; setTimeout(() => { $(msgEl).textContent = ''; }, 2500); }
  return true;
}
$('saveThresholds').addEventListener('click', async () => {
  for (const [k] of THRESHOLDS) {
    const raw = $('th-' + k).value.trim();
    settings.thresholds[k] = raw === '' ? NaN : Number(raw); // cleared field -> default, not 1%
    settings.alertsEnabled[k] = $('th-on-' + k).checked;
  }
  if (await persist('thresholdMsg')) { renderThresholds(); toast('Alert thresholds saved.'); }
});
$('saveSettings').addEventListener('click', async () => {
  settings.reducedMotion = $('optMotion').checked;
  settings.notifications = $('optNotify').checked;
  if (await persist('settingsMsg')) toast('Settings saved.');
});
/* Runtime-only by default: re-rendering every form here silently wiped
   unsaved edits in the other form (thresholds vs settings checkboxes)
   whenever one of them, or the interval selector, was saved. */
function applySettings(syncForms = false) {
  $('interval').value = String(settings.intervalMs);
  document.body.classList.toggle('reduced-motion',
    settings.reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (syncForms) {
    $('optMotion').checked = settings.reducedMotion;
    $('optNotify').checked = settings.notifications;
    renderThresholds();
  }
  restartTimer();
}
$('interval').addEventListener('change', async e => {
  settings.intervalMs = Number(e.target.value);
  await persist(null);
});
$('pauseBtn').addEventListener('click', () => {
  paused = !paused;
  $('pauseBtn').textContent = paused ? 'Resume' : 'Pause';
  $('pauseBtn').setAttribute('aria-pressed', String(paused));
  $('liveDot').classList.toggle('paused', paused);
  $('liveDot').setAttribute('aria-label', paused ? 'Sampling paused' : 'Live sampling');
  restartTimer();
  if (!paused) refresh();
});

/* Export, guide, pro */
$('exportCsv').addEventListener('click', () => doExport('csv'));
$('exportJson').addEventListener('click', () => doExport('json'));
async function doExport(kind) {
  if (historyRange !== 'live') await loadRange(true);
  const points = activeSeries();
  if (points.length < 1)
    return toast('No history in this range yet. Wait for samples first.');
  try {
    const res = await api.exportHistory(kind, points);
    toast(res.ok ? `History exported to ${res.filePath}` : res.canceled ? 'Export cancelled.' : res.error);
  } catch (e) { toast('Export failed: ' + (e.message || e)); }
}
$('clearHistory').addEventListener('click', async () => {
  const confirmed = await backLawConfirm({
    title: 'Clear all history?',
    body: 'This deletes the live samples and the saved minute, hourly and daily history on this device, including top-consumer records. Settings are kept. This cannot be undone.',
    keepLabel: 'Keep history', discardLabel: 'Clear history' });
  if (!confirmed) return;
  try {
    const res = await api.historyClear();
    if (res && res.cleared) {
      history = []; rangePoints = []; procSeries.clear();
      toast('History cleared.');
    } else {
      // Saved copy still exists: keep the screen truthful, no false success.
      toast((res && res.error) || 'Saved history could not be cleared.');
    }
  } catch (e) { toast('Could not clear saved history: ' + (e.message || e)); }
  rangeFetchAt = 0; topConsumersAt = 0;
  loadRange(true); loadTopConsumers(true); drawCharts();
});
$('guideBody').innerHTML = (window.MF_GUIDE || []).map(([t, b]) =>
  `<div class="guide-item"><h3>${esc(t)}</h3><p>${esc(b)}</p></div>`).join('');

/* Sampling loop: one timer, cleared on pause/interval change/unload. */
async function refresh(force = false) {
  if (busy) { refreshQueued = true; return; }
  if (paused && !force) return;
  busy = true;
  try {
    const [snap, procs] = await Promise.all([api.snapshot(), api.processes()]);
    renderSnap(snap);
    procRows = procs.rows; procEngine = procs.engine; procTruncated = !!procs.truncated;
    renderProcs();
  } catch (e) { toast('Sampling failed: ' + (e.message || e)); }
  finally {
    busy = false;
    if (refreshQueued) { refreshQueued = false; refresh(force); }
  }
}
function restartTimer() {
  if (timer) { clearInterval(timer); timer = null; }
  if (!paused && settings) timer = setInterval(refresh, settings.intervalMs);
}
window.addEventListener('beforeunload', () => {
  if (timer) clearInterval(timer);
  clearTimeout(toastTimer);
});
window.addEventListener('resize', () => { if (currentView === 'overview') drawCharts(); });

(async () => {
  try {
    settings = await api.settingsGet();
  } catch (e) {
    settings = { intervalMs: 2000, reducedMotion: false, notifications: true,
      thresholds: { cpu: 90, memory: 90, disk: 90, temperature: 85, swap: 80 },
      alertsEnabled: { cpu: true, memory: true, disk: true, temperature: true, swap: false } };
    toast('Settings could not be loaded; defaults are in use. ' + (e.message || e));
  }
  applySettings(true);
  showView('overview');
  await refresh();
  restartTimer();
})();

/* ---------- Back law (2026-12-17) ----------
   Internal Back/navigation is immediate unless unsaved changes or a running
   operation would be lost; then a clear Keep/Discard (or Stay/Cancel)
   choice is shown. The renderer also reports dirty/running state to the
   main process, which asks Stay / Exit before the window closes. */
function backLawConfirm({ title, body, keepLabel = 'Keep editing', discardLabel = 'Discard' }) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', title);
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;' +
      'align-items:center;justify-content:center;box-sizing:border-box;' +
      'padding:18px 18px calc(18px + var(--arj-strip,82px));' +
      'background:rgba(0,0,0,.72)';
    const card = document.createElement('div');
    card.style.cssText = 'box-sizing:border-box;width:min(440px,92vw);max-height:100%;overflow:auto;' +
      'background:linear-gradient(160deg,#1c1a17,#0a0a0c 55%);color:#f5efe2;' +
      'border:1px solid #e8b33c;border-radius:16px;padding:22px;' +
      'box-shadow:0 18px 50px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.14);' +
      'font:15px/1.5 system-ui,sans-serif';
    const h = document.createElement('h2');
    h.textContent = title;
    h.style.cssText = 'margin:0 0 10px;font-size:19px;color:#ffd977;overflow-wrap:anywhere';
    const p = document.createElement('p');
    p.textContent = body;
    p.style.cssText = 'margin:0 0 18px;color:#e8e0cd;overflow-wrap:anywhere';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap';
    const keep = document.createElement('button');
    keep.type = 'button'; keep.textContent = keepLabel;
    keep.style.cssText = 'min-height:44px;padding:10px 18px;border-radius:10px;cursor:pointer;' +
      'background:transparent;color:#ffd977;border:1px solid #e8b33c;font:inherit;font-weight:600';
    const discard = document.createElement('button');
    discard.type = 'button'; discard.textContent = discardLabel;
    discard.style.cssText = 'min-height:44px;padding:10px 18px;border-radius:10px;cursor:pointer;' +
      'background:linear-gradient(160deg,#ff4d55,#b3001b);color:#fff;border:1px solid #ff8a90;' +
      'font:inherit;font-weight:700;box-shadow:inset 0 1px 0 rgba(255,255,255,.35)';
    const done = value => {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(value);
    };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
    };
    document.addEventListener('keydown', onKey, true);
    keep.addEventListener('click', () => done(false));
    discard.addEventListener('click', () => done(true));
    overlay.addEventListener('click', e => { if (e.target === overlay) done(false); });
    row.append(keep, discard);
    card.append(h, p, row);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    keep.focus();
  });
}
let __backLawLastState = '';
function backLawReport(bridge, dirty, running, detail) {
  const state = { dirty: !!dirty, running: !!running, detail: detail || '' };
  const key = JSON.stringify(state);
  if (key === __backLawLastState) return;
  __backLawLastState = key;
  try {
    if (bridge && typeof bridge.reportExitState === 'function') bridge.reportExitState(state);
  } catch { /* main process also tracks running work itself */ }
}
function backLawWatch(bridge, check) {
  const tick = () => {
    try {
      const r = check() || {};
      backLawReport(bridge, r.dirty, r.running, r.detail);
    } catch { /* a transient DOM state must never break the app */ }
  };
  tick();
  setInterval(tick, 600);
}

backLawWatch(window.monitorForge, () => {
  if (!settings) return {};
  let dirty = false;
  for (const [k] of THRESHOLDS) {
    const th = $('th-' + k), on = $('th-on-' + k);
    if (th && Number(th.value) !== settings.thresholds[k]) dirty = true;
    if (on && on.checked !== settings.alertsEnabled[k]) dirty = true;
  }
  if ($('optMotion') && $('optMotion').checked !== settings.reducedMotion) dirty = true;
  if ($('optNotify') && $('optNotify').checked !== settings.notifications) dirty = true;
  return { dirty, detail: dirty ? 'Alert thresholds or settings have unsaved changes.' : '' };
});
