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
  // Unreadable /proc/stat or a counter reset is unavailable, never a
  // fabricated idle 0%.
  if (!a || !b || !(b.total > a.total)) return null;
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
  // Missing fields are unavailable (null), never fabricated zeros: an
  // unreadable /proc/meminfo must not render as 'swap 0 B of 0 B,
  // cached 0 B'. A present SwapTotal of 0 is a real no-swap system.
  const total = m.MemTotal > 0 ? m.MemTotal : null;
  const available = total == null ? null
    : Math.min(total, m.MemAvailable != null ? m.MemAvailable : (m.MemFree || 0));
  const used = total == null ? null : Math.max(0, total - available);
  const hasCache = m.Cached != null || m.Buffers != null;
  const hasSwap = m.SwapTotal != null && m.SwapFree != null;
  return { total, available,
    free: total == null ? null : Math.min(total, m.MemFree || 0), used,
    cached: total != null && hasCache
      ? Math.min(total, (m.Cached || 0) + (m.Buffers || 0)) : null,
    percent: total ? Math.round(1000 * used / total) / 10 : null,
    swapTotal: hasSwap ? m.SwapTotal : null,
    swapFree: hasSwap ? m.SwapFree : null,
    swapUsed: hasSwap ? Math.max(0, m.SwapTotal - m.SwapFree) : null };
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
    // No previous sample, or a counter reset/wrap: rate is unavailable
    // (null), never a fabricated 0 B/s and never a false spike.
    const rx = p && r.rxBytes >= p.rxBytes ? (r.rxBytes - p.rxBytes) / dt : null;
    const tx = p && r.txBytes >= p.txBytes ? (r.txBytes - p.txBytes) / dt : null;
    return { ...r, rxRate: rx == null ? null : Math.round(rx),
      txRate: tx == null ? null : Math.round(tx) };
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
  // No elapsed interval or a counter reset: unavailable, never fake 0%.
  const dt = Number(elapsedSec); if (!(dt > 0) || curTicks < prevTicks) return null;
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
// Empty/unreadable sysfs text is unavailable (null), never a fabricated 0:
// Number('') === 0 would invent an idle GPU, empty battery or empty disk.
function parseSysfsNumber(text) {
  const t = String(text == null ? '' : text).trim();
  if (!t) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}
// Root-disk percent only from the root filesystem itself; no df rows (or
// no root row) means unavailable, not 0% and not some other mount's value.
function rootDiskPercent(disks) {
  const root = (Array.isArray(disks) ? disks : []).find(d => d && d.mount === '/');
  return root && Number.isFinite(root.percent) ? root.percent : null;
}
// Same pid + same comm can still be a reused pid; only the kernel start
// time identifies the process instance a CPU delta belongs to.
function sameProcessInstance(prev, comm, startTicks) {
  return !!(prev && prev.comm === comm && Number(startTicks) > 0 &&
    prev.startTicks === Number(startTicks));
}
function healthScore(s) {
  if (!Number.isFinite(s.cpuPercent) || !Number.isFinite(s.memPercent)) return null;
  let score = 100;
  score -= clamp(s.cpuPercent - 70, 0, 30) * 0.5;
  score -= clamp(s.memPercent - 75, 0, 25) * 0.8;
  if (Number.isFinite(s.diskPercent)) score -= clamp(s.diskPercent - 80, 0, 20) * 1.2;
  score -= clamp(((s.load1 || 0) / Math.max(1, s.cores || 1) - 1) * 10, 0, 15);
  return Math.round(clamp(score, 0, 100));
}
function escapeCsv(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function historyCsv(history) {
  const head = 'timestamp_iso,cpu_percent,memory_percent,rx_bytes_per_sec,tx_bytes_per_sec,cpu_max_percent,memory_max_percent,rx_max_bytes_per_sec,tx_max_bytes_per_sec,samples\n';
  const num = v => (typeof v === 'number' && Number.isFinite(v)) ? v : 0;
  const rows = (history || []).filter(h => h && Number.isFinite(h.at) &&
    !Number.isNaN(new Date(h.at).getTime()))
    .map(h => [new Date(h.at).toISOString(), clamp(h.cpu, 0, 100), clamp(h.mem, 0, 100),
      Math.max(0, num(h.rx)), Math.max(0, num(h.tx)),
      clamp(h.cpuMax != null ? h.cpuMax : h.cpu, 0, 100),
      clamp(h.memMax != null ? h.memMax : h.mem, 0, 100),
      Math.max(Math.max(0, num(h.rx)), num(h.rxMax)),
      Math.max(Math.max(0, num(h.tx)), num(h.txMax)),
      // Bucket sample count survives export: averages without n cannot
      // be re-weighted or audited.
      Math.min(1000000, Math.max(1, Math.floor(num(h.n)) || 1))]
      .map(escapeCsv).join(','));
  return head + rows.join('\n') + (rows.length ? '\n' : '');
}

/* ---- Persistent long-term history (free, offline, bounded) ----
   Three downsampled tiers survive restart: minute buckets for 24 hours,
   hourly buckets for 14 days, daily buckets (local calendar day) for
   366 days. Each bucket keeps the sample-weighted average and the peak,
   so a short spike is never averaged away invisibly. Storage is capped
   by construction (about 1440 + 336 + 366 small buckets) so it stays
   light on low-end hardware and never grows without bound. */
const HISTORY_LIMITS = Object.freeze({ minutes: 1440, hourly: 336, daily: 366,
  procMinutes: 90, procPerMinute: 20, maxPoints: 360 });
const HISTORY_RANGES = Object.freeze({
  live: null,
  '1h': { tier: 'minutes', spanMs: 3600e3 },
  '24h': { tier: 'minutes', spanMs: 24 * 3600e3 },
  '7d': { tier: 'hourly', spanMs: 7 * 24 * 3600e3 },
  '30d': { tier: 'daily', spanMs: 30 * 24 * 3600e3 },
  '90d': { tier: 'daily', spanMs: 90 * 24 * 3600e3 },
  '1y': { tier: 'daily', spanMs: 366 * 24 * 3600e3 },
});
const r2 = v => Math.round(v * 100) / 100;
function bucketStart(at, tier) {
  if (tier === 'minutes') return Math.floor(at / 60000) * 60000;
  if (tier === 'hourly') return Math.floor(at / 3600e3) * 3600e3;
  const d = new Date(at); d.setHours(0, 0, 0, 0); return d.getTime(); // local day
}
function cleanBucket(b, tier, now) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  const at = Number(b.at);
  if (!Number.isFinite(at) || at < 0 || at > now + 3600e3) return null;
  const n = Math.floor(Number(b.n));
  if (!Number.isFinite(n) || n < 1 || n > 1000000) return null;
  const pct = v => (typeof v === 'number' && Number.isFinite(v)) ? r2(clamp(v, 0, 100)) : null;
  const rate = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0)
    ? Math.min(Math.round(v), 1e12) : null;
  const cpu = pct(b.cpu), mem = pct(b.mem), rx = rate(b.rx), tx = rate(b.tx);
  if (cpu == null || mem == null || rx == null || tx == null) return null;
  return { at: bucketStart(at, tier), n, cpu, mem, rx, tx,
    cpuMax: Math.max(cpu, pct(b.cpuMax) ?? cpu), memMax: Math.max(mem, pct(b.memMax) ?? mem),
    rxMax: Math.max(rx, rate(b.rxMax) ?? rx), txMax: Math.max(tx, rate(b.txMax) ?? tx) };
}
function cleanTier(list, tier, now, cap, spanMs) {
  const byAt = new Map();
  for (const raw of (Array.isArray(list) ? list.slice(0, cap * 4) : [])) {
    const b = cleanBucket(raw, tier, now);
    if (!b || b.at < now - spanMs) continue;
    const prev = byAt.get(b.at);
    if (!prev) { byAt.set(b.at, b); continue; }
    const n = prev.n + b.n; // merge duplicates by sample weight, keep peaks
    byAt.set(b.at, { at: b.at, n,
      cpu: r2((prev.cpu * prev.n + b.cpu * b.n) / n),
      mem: r2((prev.mem * prev.n + b.mem * b.n) / n),
      rx: Math.round((prev.rx * prev.n + b.rx * b.n) / n),
      tx: Math.round((prev.tx * prev.n + b.tx * b.n) / n),
      cpuMax: Math.max(prev.cpuMax, b.cpuMax), memMax: Math.max(prev.memMax, b.memMax),
      rxMax: Math.max(prev.rxMax, b.rxMax), txMax: Math.max(prev.txMax, b.txMax) });
  }
  return [...byAt.values()].sort((a, b) => a.at - b.at).slice(-cap);
}
function cleanComm(v) {
  // Process names may legitimately contain RTL/local-language text: keep
  // them byte-faithful, only strip control characters and cap length.
  return String(v == null ? '' : v).replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 128);
}
function cleanProcMinutes(list, now) {
  const byAt = new Map();
  for (const raw of (Array.isArray(list) ? list.slice(0, 400) : [])) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.top)) continue;
    const at = Number(raw.at);
    if (!Number.isFinite(at) || at < now - HISTORY_LIMITS.procMinutes * 60000 ||
        at > now + 3600e3) continue;
    const samples = Math.floor(Number(raw.samples));
    if (!Number.isFinite(samples) || samples < 1 || samples > 100000) continue;
    const top = [];
    const seen = new Set();
    for (const t of raw.top.slice(0, HISTORY_LIMITS.procPerMinute * 2)) {
      if (!t || typeof t !== 'object') continue;
      const comm = cleanComm(t.comm);
      const cpuSum = Number(t.cpuSum), rssMax = Number(t.rssMax);
      if (!comm || seen.has(comm) || !Number.isFinite(cpuSum) || cpuSum < 0 ||
          cpuSum > 1e9 || !Number.isFinite(rssMax) || rssMax < 0 || rssMax > 1e15) continue;
      seen.add(comm);
      top.push({ comm, cpuSum: r2(cpuSum), rssMax: Math.round(rssMax) });
      if (top.length >= HISTORY_LIMITS.procPerMinute) break;
    }
    if (top.length) byAt.set(bucketStart(at, 'minutes'),
      { at: bucketStart(at, 'minutes'), samples, top });
  }
  return [...byAt.values()].sort((a, b) => a.at - b.at)
    .slice(-HISTORY_LIMITS.procMinutes);
}
function emptyHistoryStore() {
  return { version: 1, minutes: [], hourly: [], daily: [], procMinutes: [] };
}
// Corrupt/hostile storage never throws and never poisons the UI: every
// field is re-validated, out-of-range values are dropped or clamped.
function sanitizeHistoryStore(input, now = Date.now()) {
  const s = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {};
  const t = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  return { version: 1,
    minutes: cleanTier(s.minutes, 'minutes', t, HISTORY_LIMITS.minutes, 25 * 3600e3),
    hourly: cleanTier(s.hourly, 'hourly', t, HISTORY_LIMITS.hourly, 15 * 24 * 3600e3),
    daily: cleanTier(s.daily, 'daily', t, HISTORY_LIMITS.daily, 400 * 24 * 3600e3),
    procMinutes: cleanProcMinutes(s.procMinutes, t) };
}
function foldSample(list, tier, at, v, cap, spanMs) {
  const start = bucketStart(at, tier);
  let b = list.length && list[list.length - 1].at === start
    ? list[list.length - 1] : list.find(x => x.at === start);
  if (!b) {
    b = { at: start, n: 0, cpu: 0, mem: 0, rx: 0, tx: 0,
      cpuMax: 0, memMax: 0, rxMax: 0, txMax: 0 };
    list.push(b); list.sort((a, c) => a.at - c.at);
  }
  const n = b.n + 1;
  b.cpu = r2((b.cpu * b.n + v.cpu) / n); b.mem = r2((b.mem * b.n + v.mem) / n);
  b.rx = Math.round((b.rx * b.n + v.rx) / n); b.tx = Math.round((b.tx * b.n + v.tx) / n);
  b.cpuMax = Math.max(b.cpuMax, v.cpu); b.memMax = Math.max(b.memMax, v.mem);
  b.rxMax = Math.max(b.rxMax, v.rx); b.txMax = Math.max(b.txMax, v.tx);
  b.n = n;
  while (list.length && (list.length > cap || list[0].at < at - spanMs)) list.shift();
}
function recordHistorySample(store, sample) {
  const at = Number(sample && sample.at);
  if (!Number.isFinite(at) || at <= 0) return store;
  // A sample with any unavailable metric is not recorded: clamp(null)
  // would invent a 0 and poison averages/peaks.
  if (![sample.cpu, sample.mem, sample.rx, sample.tx]
      .every(v => typeof v === 'number' && Number.isFinite(v))) return store;
  const v = { cpu: r2(clamp(sample.cpu, 0, 100)), mem: r2(clamp(sample.mem, 0, 100)),
    rx: Math.min(1e12, Math.max(0, Math.round(sample.rx))),
    tx: Math.min(1e12, Math.max(0, Math.round(sample.tx))) };
  foldSample(store.minutes, 'minutes', at, v, HISTORY_LIMITS.minutes, 25 * 3600e3);
  foldSample(store.hourly, 'hourly', at, v, HISTORY_LIMITS.hourly, 15 * 24 * 3600e3);
  foldSample(store.daily, 'daily', at, v, HISTORY_LIMITS.daily, 400 * 24 * 3600e3);
  return store;
}
function recordProcessSample(store, rows, at) {
  const t = Number(at);
  if (!Number.isFinite(t) || t <= 0 || !Array.isArray(rows)) return store;
  const byComm = new Map();
  for (const r of rows.slice(0, 8192)) {
    const comm = cleanComm(r && r.comm); if (!comm) continue;
    if (typeof r.cpuPercent !== 'number' || !Number.isFinite(r.cpuPercent))
      continue; // first/new-process sample: unknown, not a recorded 0
    const cpu = clamp(r.cpuPercent, 0, 10000);
    const rss = Math.min(1e15, Math.max(0, Number(r.rss) || 0));
    const e = byComm.get(comm) || { comm, cpuSum: 0, rssMax: 0 };
    e.cpuSum = r2(e.cpuSum + cpu); e.rssMax = Math.max(e.rssMax, rss);
    byComm.set(comm, e);
  }
  const top = [...byComm.values()]
    .sort((a, b) => b.cpuSum - a.cpuSum || b.rssMax - a.rssMax)
    .slice(0, HISTORY_LIMITS.procPerMinute);
  if (!top.length) return store;
  const start = bucketStart(t, 'minutes');
  let bucket = store.procMinutes.find(x => x.at === start);
  if (!bucket) {
    bucket = { at: start, samples: 0, top: [] };
    store.procMinutes.push(bucket);
    store.procMinutes.sort((a, b) => a.at - b.at);
  }
  bucket.samples += 1;
  const merged = new Map(bucket.top.map(x => [x.comm, { ...x }]));
  for (const e of top) {
    const prev = merged.get(e.comm);
    if (prev) { prev.cpuSum = r2(prev.cpuSum + e.cpuSum);
      prev.rssMax = Math.max(prev.rssMax, e.rssMax); }
    else merged.set(e.comm, { ...e });
  }
  bucket.top = [...merged.values()]
    .sort((a, b) => b.cpuSum - a.cpuSum || b.rssMax - a.rssMax)
    .slice(0, HISTORY_LIMITS.procPerMinute);
  while (store.procMinutes.length &&
      (store.procMinutes.length > HISTORY_LIMITS.procMinutes ||
       store.procMinutes[0].at < t - HISTORY_LIMITS.procMinutes * 60000))
    store.procMinutes.shift();
  return store;
}
// Top consumers over the last hour: average CPU across every sample in
// the window (a one-minute burst cannot outrank steady load), peak
// memory, and how many minutes the process was seen in the top set.
function topConsumers(store, now = Date.now(), limit = 8) {
  const from = now - 3600e3;
  const buckets = (store.procMinutes || []).filter(b => b.at >= from && b.at <= now + 60000);
  const totalSamples = buckets.reduce((a, b) => a + b.samples, 0);
  if (!totalSamples) return { consumers: [], samples: 0, minutes: 0, from };
  const byComm = new Map();
  for (const b of buckets) for (const t of b.top) {
    const e = byComm.get(t.comm) ||
      { comm: t.comm, cpuSum: 0, rssMax: 0, minutesSeen: 0 };
    e.cpuSum += t.cpuSum; e.rssMax = Math.max(e.rssMax, t.rssMax);
    e.minutesSeen += 1; byComm.set(t.comm, e);
  }
  const consumers = [...byComm.values()].map(e => ({
    comm: e.comm, avgCpu: r2(e.cpuSum / totalSamples),
    peakRss: e.rssMax, minutesSeen: e.minutesSeen }))
    .sort((a, b) => b.avgCpu - a.avgCpu || b.peakRss - a.peakRss)
    .slice(0, Math.max(1, Math.min(20, Math.floor(limit) || 8)));
  return { consumers, samples: totalSamples, minutes: buckets.length, from };
}
function downsamplePoints(points, maxPoints = HISTORY_LIMITS.maxPoints) {
  if (points.length <= maxPoints) return points;
  const group = Math.ceil(points.length / maxPoints);
  const out = [];
  for (let i = 0; i < points.length; i += group) {
    const chunk = points.slice(i, i + group);
    const n = chunk.reduce((a, p) => a + (p.n || 1), 0);
    const wavg = k => chunk.reduce((a, p) => a + p[k] * (p.n || 1), 0) / n;
    out.push({ at: chunk[0].at, n, cpu: r2(wavg('cpu')), mem: r2(wavg('mem')),
      rx: Math.round(wavg('rx')), tx: Math.round(wavg('tx')),
      cpuMax: Math.max(...chunk.map(p => p.cpuMax ?? p.cpu)),
      memMax: Math.max(...chunk.map(p => p.memMax ?? p.mem)),
      rxMax: Math.max(...chunk.map(p => p.rxMax ?? p.rx)),
      txMax: Math.max(...chunk.map(p => p.txMax ?? p.tx)) });
  }
  return out;
}
function historyRange(store, range, now = Date.now()) {
  if (!Object.prototype.hasOwnProperty.call(HISTORY_RANGES, range)) return null;
  const spec = HISTORY_RANGES[range];
  if (!spec) return null;
  const points = (store[spec.tier] || [])
    .filter(b => b.at >= now - spec.spanMs && b.at <= now + 3600e3)
    .map(b => ({ ...b }));
  const shown = downsamplePoints(points);
  const n = points.reduce((a, p) => a + p.n, 0);
  const wavg = k => n ? r2(points.reduce((a, p) => a + p[k] * p.n, 0) / n) : 0;
  return { range, tier: spec.tier, points: shown, buckets: points.length,
    samples: n, avgCpu: wavg('cpu'), avgMem: wavg('mem'),
    peakCpu: points.length ? Math.max(...points.map(p => p.cpuMax)) : 0,
    peakMem: points.length ? Math.max(...points.map(p => p.memMax)) : 0,
    peakRx: points.length ? Math.max(...points.map(p => p.rxMax ?? p.rx)) : 0,
    peakTx: points.length ? Math.max(...points.map(p => p.txMax ?? p.tx)) : 0,
    from: points.length ? points[0].at : null,
    to: points.length ? points[points.length - 1].at : null };
}
/* Chart time axis: x is real time, and a gap far larger than the typical
   sampling interval breaks the line instead of compressing missing time
   into a false slope. Returns segments of point indices. */
function chartSegments(points) {
  const pts = Array.isArray(points) ? points : [];
  if (pts.length < 2) return pts.length ? [[0]] : [];
  const gaps = [];
  for (let i = 1; i < pts.length; i++) gaps.push(Math.max(0, pts[i].at - pts[i - 1].at));
  const sorted = gaps.filter(g => g > 0).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const breakGap = median ? median * 3 : Infinity;
  const segments = [[0]];
  for (let i = 1; i < pts.length; i++) {
    if (gaps[i - 1] > breakGap) segments.push([i]);
    else segments[segments.length - 1].push(i);
  }
  return segments;
}
// Thermal zones report millidegrees; 0 and below-zero readings are real
// (cold hardware), only implausible values are unavailable.
function parseThermalMilliC(v) {
  return (typeof v === 'number' && Number.isFinite(v) && v > -50000 && v < 200000)
    ? Math.round(v / 100) / 10 : null;
}
/* GPU / block-device readouts from sysfs only: no helper process, no
   administrator rights, no network. Anything the kernel does not expose
   is reported as unavailable by the caller, never invented. */
function sanitizeGpuDevices(list) {
  const out = [];
  for (const g of (Array.isArray(list) ? list.slice(0, 8) : [])) {
    if (!g || typeof g !== 'object') continue;
    const name = cleanComm(g.name).slice(0, 64); if (!name) continue;
    const busy = (typeof g.busyPercent === 'number' && Number.isFinite(g.busyPercent))
      ? r2(clamp(g.busyPercent, 0, 100)) : null;
    // Only real numbers count: Number(null)===0 invented '0 B used'.
    const vramTotal = (typeof g.vramTotal === 'number' && Number.isFinite(g.vramTotal) &&
      g.vramTotal > 0) ? Math.min(g.vramTotal, 1e15) : null;
    const vramUsed = (typeof g.vramUsed === 'number' && Number.isFinite(g.vramUsed) &&
      g.vramUsed >= 0) ? Math.min(g.vramUsed, vramTotal || 1e15) : null;
    out.push({ name, busyPercent: busy, vramUsed, vramTotal,
      available: busy != null || vramTotal != null });
  }
  return out;
}
function sanitizeBlockDevices(list) {
  const out = [];
  for (const d of (Array.isArray(list) ? list.slice(0, 32) : [])) {
    if (!d || typeof d !== 'object') continue;
    const name = cleanComm(d.name).slice(0, 64);
    if (!name || /^(loop|ram|dm-|sr)/.test(name)) continue;
    const sizeBytes = (Number.isFinite(Number(d.sizeBytes)) && Number(d.sizeBytes) > 0)
      ? Math.min(Number(d.sizeBytes), 1e16) : null;
    out.push({ name, model: cleanComm(d.model).slice(0, 96) || null,
      sizeBytes, rotational: d.rotational === true ? true
        : d.rotational === false ? false : null,
      // SMART health needs a privileged tool; MonitorForge never asks for
      // administrator rights, so health is honestly unavailable here.
      smartAvailable: false });
  }
  return out;
}

module.exports = { clamp, formatBytes, formatRate, formatUptime, parseCpuStat, cpuPercent,
  perCorePercents, parseMeminfo, parseNetDev, netRates, parseDf, parseProcStat, parseProcStatus,
  cleanCmdline, processCpuPercent, DEFAULT_SETTINGS, validateSettings, evaluateAlerts,
  validateKillRequest, ringPush, sortProcesses, filterProcesses, healthScore, escapeCsv, historyCsv,
  HISTORY_LIMITS, HISTORY_RANGES, bucketStart, emptyHistoryStore, sanitizeHistoryStore,
  recordHistorySample, recordProcessSample, topConsumers, downsamplePoints, historyRange,
  sanitizeGpuDevices, sanitizeBlockDevices, parseSysfsNumber, rootDiskPercent,
  sameProcessInstance, chartSegments, parseThermalMilliC };
