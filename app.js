'use strict';
const $ = id => document.getElementById(id);
const api = window.monitorForge;
let settings = null, timer = null, paused = false, busy = false, refreshQueued = false;
let history = [], lastSnap = null, procRows = [], procEngine = '', procTruncated = false;
let sortKey = 'cpu', sortDir = -1, selectedPid = null, pendingKill = null;
let currentView = 'overview';
/* CSP style-src 'self' blocks inline style attributes, so bar widths are
   carried in data-pct and applied through CSSOM as a custom property. */
function paintBars() {
  document.querySelectorAll('[data-pct]').forEach(el => {
    const v = Math.min(100, Math.max(0, Number(el.dataset.pct) || 0));
    el.style.setProperty('--pct', `${v}%`);
  });
}
new MutationObserver(paintBars).observe(document.documentElement, { childList: true, subtree: true });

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
  if (name === 'overview') drawCharts();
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
    card('CPU', s.cpuPercent + '%', `${s.coresCount} cores · load ${s.load.map(x => x.toFixed(2)).join(' ')}`, s.cpuPercent),
    card('Memory', s.memPercent + '%', `${fmtBytes(s.memUsed)} of ${fmtBytes(s.memTotal)}`, s.memPercent),
    card('Disk /', s.diskPercent + '%', 'root filesystem', s.diskPercent),
    card('Network', fmtRate(s.rxRate + s.txRate), `↓ ${fmtRate(s.rxRate)}  ↑ ${fmtRate(s.txRate)}`, null),
    card('Health', String(s.health), 'composite score / 100', s.health, true),
    card('Uptime', fmtUptime(s.uptimeSec),
      [s.tempC != null ? s.tempC + ' °C' : 'no temp sensor',
       s.batteryPercent != null ? `battery ${s.batteryPercent}%${s.charging ? ' charging' : ''}` : 'no battery'].join(' · '), null),
  ].join('');
  $('cores').innerHTML = (s.cores || []).map(c =>
    `<div class="core-row"><span>${esc(c.name)}</span>
     <div class="bar${c.percent >= 90 ? ' hot' : ''}"><i data-pct="${c.percent}"></i></div>
     <span>${c.percent}%</span></div>`).join('') || '<p class="muted">Per-core data unavailable.</p>';
  $('sysLine').textContent =
    `${s.cpuModel} · kernel ${s.kernel} · ${s.arch} · swap ${fmtBytes(s.swapUsed)} of ${fmtBytes(s.swapTotal)} · cached ${fmtBytes(s.memCached)} · user ${s.user}`;
  renderDisks(s); renderAlerts(s);
  history.push({ at: s.at, cpu: s.cpuPercent, mem: s.memPercent, rx: s.rxRate, tx: s.txRate });
  if (history.length > 300) history = history.slice(-300);
  if (currentView === 'overview') drawCharts();
}
function renderDisks(s) {
  $('diskList').innerHTML = (s.disks || []).map(d =>
    `<div class="list-row"><div class="grow"><strong>${esc(d.mount)}</strong>
     <div class="muted small">${esc(d.filesystem)} · ${fmtBytes(d.used)} used · ${fmtBytes(d.avail)} available of ${fmtBytes(d.total)}</div>
     <div class="bar${d.percent >= 90 ? ' hot' : ''}"><i data-pct="${d.percent}"></i></div></div>
     <strong>${d.percent}%</strong></div>`).join('') || '<p class="muted">No filesystems reported.</p>';
  $('netList').innerHTML = (s.nets || []).map(n =>
    `<div class="list-row"><div class="grow"><strong>${esc(n.iface)}</strong>
     <div class="muted small">↓ ${fmtRate(n.rxRate)} · ↑ ${fmtRate(n.txRate)} · errors ${n.rxErrors + n.txErrors} · dropped ${n.rxDropped + n.txDropped}</div></div>
     <span class="muted">total ↓ ${fmtBytes(n.rxBytes)} · ↑ ${fmtBytes(n.txBytes)}</span></div>`).join('')
    || '<p class="muted">No network interfaces reported.</p>';
}
function renderAlerts(s) {
  const log = s.alertLog || [];
  $('alertHistory').innerHTML = log.length ? log.map(a =>
    `<div class="alert-row"><strong>${esc(a.label)}</strong> — ${esc(a.message)}
     <div class="muted small">${esc(new Date(a.at).toLocaleString())}</div></div>`).join('')
    : '<p class="muted">No alerts yet.</p>';
  if (s.newAlerts && s.newAlerts.length) toast(s.newAlerts[0].message);
}
function drawLine(ctx, data, max, color, w, h) {
  if (data.length < 2) return;
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
  data.forEach((v, i) => {
    const x = i / (Math.max(1, history.length - 1)) * (w - 8) + 4;
    const y = h - 6 - Math.min(1, v / max) * (h - 16);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.stroke();
}
function drawCharts() {
  for (const [id, series, max, note] of [
    ['chartCpu', [history.map(h => h.cpu), history.map(h => h.mem)], 100, 'chartNote'],
    ['chartNet', [history.map(h => h.rx), history.map(h => h.tx)],
      Math.max(1024, ...history.map(h => Math.max(h.rx, h.tx))), 'netNote'],
  ]) {
    const c = $(id); if (!c || !c.clientWidth) continue;
    const dpr = window.devicePixelRatio || 1;
    c.width = c.clientWidth * dpr; c.height = (id === 'chartCpu' ? 150 : 110) * dpr;
    const ctx = c.getContext('2d'); ctx.scale(dpr, dpr);
    const w = c.clientWidth, h = id === 'chartCpu' ? 150 : 110;
    ctx.strokeStyle = '#2c2c34'; ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(0, h * i / 4); ctx.lineTo(w, h * i / 4); ctx.stroke(); }
    drawLine(ctx, series[0], max, '#e8b33c', w, h);
    drawLine(ctx, series[1], max, '#ff4d55', w, h);
    $(note).textContent = history.length < 2 ? 'collecting samples…'
      : id === 'chartNet' ? `peak scale ${fmtRate(max)} · ${history.length} samples`
      : `${history.length} samples`;
  }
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
     <td class="name"><strong>${esc(r.comm)}</strong><div class="muted small">${esc((r.cmdline || '').slice(0, 110))}</div></td>
     <td>${r.pid}</td><td>${r.cpuPercent}%</td>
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
    `<div class="list-row"><div class="grow"><strong>${esc(r.comm)}</strong>
     <span class="muted small">PID ${r.pid} · ${fmtBytes(r.rss)}</span></div><strong>${r.cpuPercent}%</strong></div>`).join('')
    || '<p class="muted">No process data yet.</p>';
  restoreFocus($('procBody'), savedFocus);
  if (selectedPid != null) renderDetail();
}
function selectProc(pid) { selectedPid = pid; renderProcs(); }
function renderDetail() {
  const r = procRows.find(x => x.pid === selectedPid);
  const el = $('procDetail');
  if (!r) { el.hidden = true; delete el.dataset.sig; return; }
  el.hidden = false;
  const savedFocus = captureFocus(el);
  const html = `<h2>${esc(r.comm)} <span class="muted">PID ${r.pid}</span></h2>
    <p class="muted overflow-any">${esc(r.cmdline || '(no command line)')}</p>
    <p>State: ${esc(STATE[r.state] || r.state)} · Parent PID: ${r.ppid} · Threads: ${r.threads} ·
       CPU: ${r.cpuPercent}% · Memory: ${fmtBytes(r.rss)} (${r.memPercent}%) ·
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
  restoreFocus(el, savedFocus);
  $('killTerm').addEventListener('click', () => askKill(r, 'SIGTERM'));
  $('killKill').addEventListener('click', () => askKill(r, 'SIGKILL'));
  $('detailClose').addEventListener('click', () => { selectedPid = null; el.hidden = true; delete el.dataset.sig; renderProcs(); });
}
function askKill(r, signal) {
  pendingKill = { pid: r.pid, signal, comm: r.comm };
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
  const { pid, signal, comm } = pendingKill;
  closeModal();
  try {
    const res = await api.kill(pid, signal, true, comm);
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
  if (history.length < 1) return toast('No history yet. Wait for a sample first.');
  try {
    const res = await api.exportHistory(kind, history);
    toast(res.ok ? `History exported to ${res.filePath}` : res.canceled ? 'Export cancelled.' : res.error);
  } catch (e) { toast('Export failed: ' + (e.message || e)); }
}
$('clearHistory').addEventListener('click', () => { history = []; drawCharts(); toast('History cleared.'); });
$('githubBtn').addEventListener('click', async () => {
  try {
    const res = await api.openGithub();
    if (res && !res.ok) toast('Could not open GitHub: ' + res.error);
  } catch (e) { toast('Could not open GitHub: ' + (e.message || e)); }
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
      'align-items:center;justify-content:center;padding:18px;box-sizing:border-box;' +
      'background:rgba(0,0,0,.72)';
    const card = document.createElement('div');
    card.style.cssText = 'box-sizing:border-box;width:min(440px,92vw);max-height:88vh;overflow:auto;' +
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
