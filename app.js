'use strict';
const $ = id => document.getElementById(id);
const api = window.monitorForge;
let settings = null, timer = null, paused = false, busy = false;
let history = [], lastSnap = null, procRows = [], procEngine = '';
let sortKey = 'cpu', sortDir = -1, selectedPid = null, pendingKill = null;
let currentView = 'overview';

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
  $('drawer').hidden = true; $('scrim').hidden = true;
  $('hamburger').setAttribute('aria-expanded', 'false');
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
    `<div class="bar${hot ? ' hot' : ''}"><i style="width:${Math.min(100, Math.max(0, percent))}%"></i></div>`;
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
     <div class="bar${c.percent >= 90 ? ' hot' : ''}"><i style="width:${c.percent}%"></i></div>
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
     <div class="bar${d.percent >= 90 ? ' hot' : ''}"><i style="width:${d.percent}%"></i></div></div>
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
function renderProcs() {
  const rows = visibleProcs();
  $('procCount').textContent = `${rows.length} of ${procRows.length} processes · ${procEngine} scanner`;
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
  if (selectedPid != null) renderDetail();
}
function selectProc(pid) { selectedPid = pid; renderProcs(); }
function renderDetail() {
  const r = procRows.find(x => x.pid === selectedPid);
  const el = $('procDetail');
  if (!r) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<h2>${esc(r.comm)} <span class="muted">PID ${r.pid}</span></h2>
    <p class="muted" style="overflow-wrap:anywhere">${esc(r.cmdline || '(no command line)')}</p>
    <p>State: ${esc(STATE[r.state] || r.state)} · Parent PID: ${r.ppid} · Threads: ${r.threads} ·
       CPU: ${r.cpuPercent}% · Memory: ${fmtBytes(r.rss)} (${r.memPercent}%) ·
       Owner: ${r.mine ? 'you' : 'uid ' + (r.uid == null ? 'unknown' : r.uid)}</p>
    <div class="row-gap wrap">
      <button class="btn danger" id="killTerm">End process (SIGTERM)…</button>
      <button class="btn ghost" id="killKill">Force end (SIGKILL)…</button>
      <button class="btn ghost" id="detailClose">Close</button>
    </div>
    <p class="muted small">Both actions open a confirmation dialog. Nothing is sent until you confirm there.</p>`;
  $('killTerm').addEventListener('click', () => askKill(r, 'SIGTERM'));
  $('killKill').addEventListener('click', () => askKill(r, 'SIGKILL'));
  $('detailClose').addEventListener('click', () => { selectedPid = null; el.hidden = true; renderProcs(); });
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
function closeModal() { $('modalWrap').hidden = true; pendingKill = null; }
$('modalCheck').addEventListener('change', e => { $('modalConfirm').disabled = !e.target.checked; });
$('modalCancel').addEventListener('click', closeModal);
$('modalWrap').addEventListener('click', e => { if (e.target === $('modalWrap')) closeModal(); });
$('modalConfirm').addEventListener('click', async () => {
  if (!pendingKill || !$('modalCheck').checked) return;
  const { pid, signal, comm } = pendingKill;
  closeModal();
  const res = await api.kill(pid, signal, true);
  toast(res.ok ? `${signal} sent to ${comm} (PID ${pid}).` : res.error);
  setTimeout(refresh, 600);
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
  settings = await api.settingsSet(settings);
  applySettings();
  if (msgEl) { $(msgEl).textContent = ' Saved.'; setTimeout(() => { $(msgEl).textContent = ''; }, 2500); }
}
$('saveThresholds').addEventListener('click', async () => {
  for (const [k] of THRESHOLDS) {
    settings.thresholds[k] = Number($('th-' + k).value);
    settings.alertsEnabled[k] = $('th-on-' + k).checked;
  }
  await persist('thresholdMsg'); renderThresholds(); toast('Alert thresholds saved.');
});
$('saveSettings').addEventListener('click', async () => {
  settings.reducedMotion = $('optMotion').checked;
  settings.notifications = $('optNotify').checked;
  await persist('settingsMsg'); toast('Settings saved.');
});
function applySettings() {
  $('interval').value = String(settings.intervalMs);
  $('optMotion').checked = settings.reducedMotion;
  $('optNotify').checked = settings.notifications;
  document.body.classList.toggle('reduced-motion',
    settings.reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  renderThresholds();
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
  const res = await api.exportHistory(kind, history);
  toast(res.ok ? `History exported to ${res.filePath}` : res.canceled ? 'Export cancelled.' : res.error);
}
$('clearHistory').addEventListener('click', () => { history = []; drawCharts(); toast('History cleared.'); });
$('githubBtn').addEventListener('click', () => api.openGithub());
$('guideBody').innerHTML = (window.MF_GUIDE || []).map(([t, b]) =>
  `<div class="guide-item"><h3>${esc(t)}</h3><p>${esc(b)}</p></div>`).join('');

/* Sampling loop: one timer, cleared on pause/interval change/unload. */
async function refresh() {
  if (busy || paused) return;
  busy = true;
  try {
    const [snap, procs] = await Promise.all([api.snapshot(), api.processes()]);
    renderSnap(snap);
    procRows = procs.rows; procEngine = procs.engine;
    renderProcs();
  } catch (e) { toast('Sampling failed: ' + (e.message || e)); }
  finally { busy = false; }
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
  settings = await api.settingsGet();
  applySettings();
  showView('overview');
  await refresh();
  restartTimer();
})();
