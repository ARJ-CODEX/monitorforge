'use strict';
// MonitorForge core: pure parsers and calculations. No I/O, no shell.
function clamp(v, lo, hi) { v = Number(v); if (!Number.isFinite(v)) return lo; return Math.min(hi, Math.max(lo, v)); }
function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  const u = ['B','KB','MB','GB','TB','PB']; let v = n, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
}
function formatRate(n) { return formatBytes(n) + '/s'; }
function formatUptime(sec) {
  sec = Math.max(0, Math.floor(Number(sec) || 0));
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m` : `${m}m ${sec % 60}s`;
}
function parseCpuStat(text) {
  const cores = []; let total = null;
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^(cpu\d*)\s+(.*)$/); if (!m) continue;
    const v = m[2].trim().split(/\s+/).map(Number);
    if (v.some(x => !Number.isFinite(x) || x < 0)) continue;
    const idle = (v[3] || 0) + (v[4] || 0);
    const sum = v.reduce((a, b) => a + b, 0);
    const row = { name: m[1], idle, total: sum, user: v[0]||0, system: v[2]||0, iowait: v[4]||0 };
    if (m[1] === 'cpu') total = row; else cores.push(row);
  }
  return { total, cores };
}
function cpuPercent(a, b) {
  if (!a || !b || !(b.total > a.total)) return 0;
  return Math.round(clamp(100 * (1 - (b.idle - a.idle) / (b.total - a.total)), 0, 100) * 10) / 10;
}
function perCorePercents(a, b) {
  if (!a || !b) return [];
  const map = new Map((a.cores || []).map(c => [c.name, c]));
  return (b.cores || []).map(c => ({ name: c.name, percent: cpuPercent(map.get(c.name), c) }));
}
function parseMeminfo(text) {
  const m = {};
  for (const line of String(text || '').split('\n')) {
    const x = line.match(/^(\w+):\s+(\d+)\s*kB/); if (x) m[x[1]] = Number(x[2]) * 1024;
  }
  const total = m.MemTotal || 0;
  const available = Math.min(total, m.MemAvailable != null ? m.MemAvailable : (m.MemFree || 0));
  const used = Math.max(0, total - available);
  return { total, available, free: Math.min(total, m.MemFree || 0), used,
    cached: Math.min(total, (m.Cached || 0) + (m.Buffers || 0)),
    percent: total ? Math.round(1000 * used / total) / 10 : 0,
    swapTotal: m.SwapTotal || 0, swapFree: m.SwapFree || 0,
    swapUsed: Math.max(0, (m.SwapTotal || 0) - (m.SwapFree || 0)) };
}
function parseNetDev(text) {
  const rows = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*([^:\s]+):\s*(.*)$/); if (!m) continue;
    const v = m[2].trim().split(/\s+/).map(Number);
    if (v.length < 16 || v.some(x => !Number.isFinite(x) || x < 0)) continue;
    rows.push({ iface: m[1], rxBytes: v[0], rxPackets: v[1], rxErrors: v[2], rxDropped: v[3],
      txBytes: v[8], txPackets: v[9], txErrors: v[10], txDropped: v[11] });
  }
  return rows;
}
function netRates(prev, cur, elapsedSec) {
  const dt = Number(elapsedSec); if (!(dt > 0)) return [];
  const map = new Map((prev || []).map(r => [r.iface, r]));
  return (cur || []).map(r => {
    const p = map.get(r.iface);
    // Counter reset/wrap: report 0 rather than a false spike.
    const rx = p && r.rxBytes >= p.rxBytes ? (r.rxBytes - p.rxBytes) / dt : 0;
    const tx = p && r.txBytes >= p.txBytes ? (r.txBytes - p.txBytes) / dt : 0;
    return { ...r, rxRate: Math.round(rx), txRate: Math.round(tx) };
  });
}
function parseDf(text) {
  const rows = [];
  for (const line of String(text || '').trim().split('\n').slice(1)) {
    const p = line.trim().split(/\s+/); if (p.length < 6) continue;
    const total = Number(p[1]), used = Number(p[2]), avail = Number(p[3]);
    const mount = p.slice(5).join(' ');
    if (!Number.isFinite(total) || !Number.isFinite(used) || !Number.isFinite(avail) ||
        total <= 0 || used < 0 || avail < 0 || /^(tmpfs|devtmpfs|udev|shm)$/.test(p[0])) continue;
    if (mount.startsWith('/snap/') || mount.startsWith('/run/')) continue;
    rows.push({ filesystem: p[0].slice(0, 200), total, used, avail, mount: mount.slice(0, 300),
      percent: Math.round(clamp(100 * used / total, 0, 100) * 10) / 10 });
  }
  return rows.sort((a, b) => b.total - a.total).slice(0, 64);
}
// /proc/<pid>/stat: comm is parenthesised and may contain spaces/parens.
function parseProcStat(text) {
  const s = String(text || '');
  const open = s.indexOf('('), close = s.lastIndexOf(')');
  if (open < 1 || close <= open) return null;
  const pid = Number(s.slice(0, open).trim());
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const comm = s.slice(open + 1, close).slice(0, 128);
  const rest = s.slice(close + 2).trim().split(/\s+/);
  // rest[0]=state(field3); utime field14 -> rest[11]; stime 15->12; num_threads 20->17; starttime 22->19; rss 24->21 (pages)
  const num = i => { const v = Number(rest[i]); return Number.isFinite(v) ? v : 0; };
  return { pid, comm, state: (rest[0] || '?').slice(0, 2), ppid: num(1),
    utime: num(11), stime: num(12), threads: num(17), startTicks: num(19), rssPages: num(21) };
}
function parseProcStatus(text) {
  const out = { uid: null, vmRss: 0 };
  for (const line of String(text || '').split('\n')) {
    let m = line.match(/^Uid:\s+(\d+)/); if (m) out.uid = Number(m[1]);
    m = line.match(/^VmRSS:\s+(\d+)\s*kB/); if (m) out.vmRss = Number(m[1]) * 1024;
  }
  return out;
}
function cleanCmdline(buf) {
  // NUL-separated argv; strip control chars, cap length. Never executed.
  return String(buf || '').replace(/\0+/g, ' ').replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 400);
}
function processCpuPercent(prevTicks, curTicks, elapsedSec, hz = 100) {
  const dt = Number(elapsedSec); if (!(dt > 0) || curTicks < prevTicks) return 0;
  return Math.round(clamp(100 * ((curTicks - prevTicks) / hz) / dt, 0, 10000) * 10) / 10;
}
const DEFAULT_SETTINGS = Object.freeze({
  intervalMs: 2000, reducedMotion: false, notifications: true,
  thresholds: { cpu: 90, memory: 90, disk: 90, temperature: 85, swap: 80 },
  alertsEnabled: { cpu: true, memory: true, disk: true, temperature: true, swap: false },
});
function validateSettings(input) {
  const s = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {};
  const t = (s.thresholds && typeof s.thresholds === 'object') ? s.thresholds : {};
  const a = (s.alertsEnabled && typeof s.alertsEnabled === 'object') ? s.alertsEnabled : {};
  // Only real numbers count: ''/true/'90' from a cleared or hostile field
  // must fall back to the default, never become a 1% (or 40 °C) threshold.
  const pct = (v, d) => (typeof v === 'number' && Number.isFinite(v))
    ? clamp(Math.round(v), 1, 100) : d;
  const intervals = [1000, 2000, 3000, 5000, 10000];
  return {
    intervalMs: intervals.includes(Number(s.intervalMs)) ? Number(s.intervalMs) : 2000,
    reducedMotion: s.reducedMotion === true,
    notifications: s.notifications !== false,
    thresholds: { cpu: pct(t.cpu, 90), memory: pct(t.memory, 90), disk: pct(t.disk, 90),
      temperature: (typeof t.temperature === 'number' && Number.isFinite(t.temperature))
        ? clamp(Math.round(t.temperature), 40, 120) : 85,
      swap: pct(t.swap, 80) },
    alertsEnabled: { cpu: a.cpu !== false, memory: a.memory !== false, disk: a.disk !== false,
      temperature: a.temperature !== false, swap: a.swap === true },
  };
}
// Returns alert events for values at/above threshold. Cooldown handled by caller state.
function evaluateAlerts(snap, settings, lastFired, now) {
  const st = validateSettings(settings); const events = []; const fired = { ...(lastFired || {}) };
  const check = (key, value, threshold, label, unit) => {
    if (!st.alertsEnabled[key] || value == null || !Number.isFinite(value)) return;
    if (value >= threshold && now - (fired[key] || 0) >= 5 * 60 * 1000) {
      fired[key] = now;
      events.push({ key, label, value: Math.round(value * 10) / 10, threshold, unit, at: now,
        message: `${label} is ${Math.round(value * 10) / 10}${unit} (threshold ${threshold}${unit}).` });
    }
  };
  check('cpu', snap.cpuPercent, st.thresholds.cpu, 'CPU usage', '%');
  check('memory', snap.memPercent, st.thresholds.memory, 'Memory usage', '%');
  check('disk', snap.diskPercent, st.thresholds.disk, 'Root disk usage', '%');
  check('temperature', snap.tempC, st.thresholds.temperature, 'Temperature', ' °C');
  check('swap', snap.swapPercent, st.thresholds.swap, 'Swap usage', '%');
  return { events, lastFired: fired };
}
function validateKillRequest(input, selfPid, blockedPids) {
  const pid = Number(input && input.pid);
  const signal = input && input.signal;
  if (!Number.isInteger(pid) || pid <= 1 || pid > 4194304) return { ok: false, error: 'Invalid process ID.' };
  if (pid === selfPid || (blockedPids && [...blockedPids].includes(pid)))
    return { ok: false, error: 'MonitorForge will not terminate itself.' };
  if (!input || typeof input.comm !== 'string' || input.comm.length > 128)
    return { ok: false, error: 'Process identity is required.' };
  if (!['SIGTERM', 'SIGKILL'].includes(signal)) return { ok: false, error: 'Signal must be SIGTERM or SIGKILL.' };
  if (!input || input.confirmed !== true) return { ok: false, error: 'Explicit confirmation is required.' };
  return { ok: true, pid, signal };
}
function ringPush(arr, item, cap = 300) {
  const out = Array.isArray(arr) ? arr.slice() : [];
  out.push(item); while (out.length > cap) out.shift(); return out;
}
function sortProcesses(rows, key, dir = -1) {
  const keys = { cpu: 'cpuPercent', memory: 'rss', pid: 'pid', name: 'comm', threads: 'threads' };
  const k = keys[key] || 'cpuPercent';
  return (rows || []).slice().sort((a, b) => {
    const x = a[k], y = b[k];
    const c = typeof x === 'string' ? String(x).localeCompare(String(y)) : (Number(x) || 0) - (Number(y) || 0);
    return c * (dir === 1 ? 1 : -1) || a.pid - b.pid;
  });
}
function filterProcesses(rows, query) {
  const q = String(query || '').trim().toLowerCase().slice(0, 100);
  if (!q) return (rows || []).slice();
  return (rows || []).filter(r => String(r.comm).toLowerCase().includes(q) ||
    String(r.cmdline || '').toLowerCase().includes(q) || String(r.pid) === q);
}
function healthScore(s) {
  let score = 100;
  score -= clamp((s.cpuPercent || 0) - 70, 0, 30) * 0.5;
  score -= clamp((s.memPercent || 0) - 75, 0, 25) * 0.8;
  score -= clamp((s.diskPercent || 0) - 80, 0, 20) * 1.2;
  score -= clamp(((s.load1 || 0) / Math.max(1, s.cores || 1) - 1) * 10, 0, 15);
  return Math.round(clamp(score, 0, 100));
}
function escapeCsv(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function historyCsv(history) {
  const head = 'timestamp_iso,cpu_percent,memory_percent,rx_bytes_per_sec,tx_bytes_per_sec\n';
  const num = v => (typeof v === 'number' && Number.isFinite(v)) ? v : 0;
  const rows = (history || []).filter(h => h && Number.isFinite(h.at) &&
    !Number.isNaN(new Date(h.at).getTime()))
    .map(h => [new Date(h.at).toISOString(), clamp(h.cpu, 0, 100), clamp(h.mem, 0, 100),
      Math.max(0, num(h.rx)), Math.max(0, num(h.tx))].map(escapeCsv).join(','));
  return head + rows.join('\n') + (rows.length ? '\n' : '');
}
module.exports = { clamp, formatBytes, formatRate, formatUptime, parseCpuStat, cpuPercent,
  perCorePercents, parseMeminfo, parseNetDev, netRates, parseDf, parseProcStat, parseProcStatus,
  cleanCmdline, processCpuPercent, DEFAULT_SETTINGS, validateSettings, evaluateAlerts,
  validateKillRequest, ringPush, sortProcesses, filterProcesses, healthScore, escapeCsv, historyCsv };
