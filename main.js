'use strict';
// MonitorForge main process (A.R.J). Least-privilege IPC, no shell, tracked children.
const { app, BrowserWindow, ipcMain, shell, Notification, dialog } = require('electron');
const { installBackLaw, killChildrenAndWait, waitUntil } = require('./back-law');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { runChild, killChildTree } = require('./run-child');
const core = require('./core');

const children = new Set();
let win = null;
let prevCpu = null, prevNet = null, prevNetAt = 0, prevProcTicks = new Map(), prevProcAt = 0;
let settings = core.validateSettings(null);
let lastFired = {};
let historyStore = core.emptyHistoryStore();
let historyNotice = '';
let historyDirty = false, historyGen = 0, historyClearing = false;
let historySaveChain = Promise.resolve(), historySaveTimer = null;
const alertLog = [];

function settingsPath() { return path.join(app.getPath('userData'), 'settings.json'); }
async function loadSettings() {
  try {
    const st = await fsp.stat(settingsPath());
    if (st.size > 65536) throw new Error('settings file too large');
    settings = core.validateSettings(JSON.parse(await fsp.readFile(settingsPath(), 'utf8')));
  } catch { settings = core.validateSettings(null); }
  return settings;
}
let settingsSaveChain = Promise.resolve();
function saveSettings(next) {
  // Serialized: a slower earlier save can never rename over a later one.
  const runSave = async () => {
    const validated = core.validateSettings(next);
    await fsp.mkdir(path.dirname(settingsPath()), { recursive: true });
    // Unique temp file per save: concurrent saves (or a planted symlink at a
    // fixed temp name) can never overwrite each other's pending record.
    const tmp = `${settingsPath()}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
    try {
      await fsp.writeFile(tmp, JSON.stringify(validated, null, 2), { mode: 0o600, flag: 'wx' });
      await fsp.rename(tmp, settingsPath());
    } catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
    // Rollback: in-memory settings change only after the disk write lands,
    // so a storage-full failure never looks saved (or clean) anywhere.
    settings = validated;
    return settings;
  };
  const result = settingsSaveChain.then(runSave, runSave);
  settingsSaveChain = result.catch(() => {});
  return result;
}
function historyPath() { return path.join(app.getPath('userData'), 'history.json'); }
async function loadHistory() {
  try {
    const st = await fsp.stat(historyPath());
    if (st.size > 2097152) throw new Error('history file too large');
    historyStore = core.sanitizeHistoryStore(
      JSON.parse(await fsp.readFile(historyPath(), 'utf8')), Date.now());
  } catch (e) {
    historyStore = core.emptyHistoryStore();
    if (e && e.code !== 'ENOENT') {
      // Quarantine corrupt history instead of silently destroying it.
      const quarantine = `${historyPath()}.corrupt-${Date.now()}`;
      await fsp.rename(historyPath(), quarantine).catch(() => {});
      historyNotice = 'Saved history was unreadable and was set aside; a fresh history has started.';
    }
  }
  return historyStore;
}
function saveHistoryNow() {
  const runSave = async () => {
    if (!historyDirty) return;
    const gen = historyGen;
    const body = JSON.stringify(historyStore);
    await fsp.mkdir(path.dirname(historyPath()), { recursive: true });
    const tmp = `${historyPath()}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
    try {
      await fsp.writeFile(tmp, body, { mode: 0o600, flag: 'wx' });
      await fsp.rename(tmp, historyPath());
      // Only clear dirty if nothing (new sample / clear) changed the
      // store while this write was in flight; otherwise the queued
      // next save must still write the newer state.
      if (historyGen === gen) historyDirty = false;
    } catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
  };
  const result = historySaveChain.then(runSave, runSave);
  historySaveChain = result.catch(() => {});
  return result;
}
function scheduleHistorySave() {
  historyGen += 1;
  // Throttled: at most one small atomic write every 20 seconds, so the
  // monitor itself stays light on low-end disks. Exit flushes the rest.
  historyDirty = true;
  if (historySaveTimer) return;
  historySaveTimer = setTimeout(() => {
    historySaveTimer = null;
    saveHistoryNow().catch(() => { /* retried on next sample/exit */ });
  }, 20000);
  if (historySaveTimer.unref) historySaveTimer.unref();
}
async function flushHistory() {
  if (historySaveTimer) { clearTimeout(historySaveTimer); historySaveTimer = null; }
  try { await saveHistoryNow(); return !historyDirty; }
  catch { return false; }
}
let hardwareCache = { at: 0, gpu: [], blockDevices: [] };
async function readHardware() {
  const now = Date.now();
  if (now - hardwareCache.at < 30000) return hardwareCache;
  const gpu = [];
  try {
    const cards = (await fsp.readdir('/sys/class/drm'))
      .filter(n => /^card\d+$/.test(n)).sort().slice(0, 8);
    for (const card of cards) {
      const base = `/sys/class/drm/${card}/device`;
      const num = async f => core.parseSysfsNumber(await readText(`${base}/${f}`));
      gpu.push({ name: card, busyPercent: await num('gpu_busy_percent'),
        vramUsed: await num('mem_info_vram_used'),
        vramTotal: await num('mem_info_vram_total') });
    }
  } catch {}
  const blocks = [];
  try {
    const names = (await fsp.readdir('/sys/class/block')).sort().slice(0, 64);
    for (const name of names) {
      if (/^(loop|ram|dm-|sr)/.test(name)) continue;
      const sectors = core.parseSysfsNumber(await readText(`/sys/class/block/${name}/size`));
      const rot = (await readText(`/sys/class/block/${name}/queue/rotational`)).trim();
      blocks.push({ name,
        model: (await readText(`/sys/class/block/${name}/device/model`)).trim(),
        sizeBytes: sectors != null && sectors > 0 ? sectors * 512 : null,
        rotational: rot === '1' ? true : rot === '0' ? false : null });
    }
  } catch {}
  hardwareCache = { at: now, gpu: core.sanitizeGpuDevices(gpu),
    blockDevices: core.sanitizeBlockDevices(blocks) };
  return hardwareCache;
}
function scannerPath() {
  const packaged = process.resourcesPath && path.join(process.resourcesPath, 'monitorforge-proc');
  if (packaged && fs.existsSync(packaged)) return packaged;
  const local = path.join(__dirname, 'bin', 'monitorforge-proc');
  return fs.existsSync(local) ? local : null;
}
function run(cmd, args, timeoutMs = 15000) {
  return runChild(cmd, args, { timeoutMs, children, maxOut: 8_000_000, maxErr: 100_000 });
}
async function readText(p) { try { return await fsp.readFile(p, 'utf8'); } catch { return ''; } }
const sleep = ms => new Promise(r => setTimeout(r, ms));

let snapshotInFlight = null, processesInFlight = null;
function snapshot() {
  // Main-process single-flight: concurrent IPC calls share one sample so
  // prevCpu/prevNet deltas can never be interleaved by two samplers.
  if (!snapshotInFlight) snapshotInFlight = snapshotOnce().finally(() => { snapshotInFlight = null; });
  return snapshotInFlight;
}
async function snapshotOnce() {
  let cpu = core.parseCpuStat(await readText('/proc/stat'));
  if (!prevCpu) { // first sample: brief delta so first paint is real, not 0
    const a = cpu; await sleep(200);
    cpu = core.parseCpuStat(await readText('/proc/stat'));
    prevCpu = a;
  }
  const cpuPercent = core.cpuPercent(prevCpu.total, cpu.total);
  const cores = core.perCorePercents(prevCpu, cpu);
  prevCpu = cpu;
  const mem = core.parseMeminfo(await readText('/proc/meminfo'));
  const netNow = core.parseNetDev(await readText('/proc/net/dev'));
  const now = Date.now();
  const nets = prevNet ? core.netRates(prevNet, netNow, (now - prevNetAt) / 1000)
    : netNow.map(r => ({ ...r, rxRate: null, txRate: null }));
  prevNet = netNow; prevNetAt = now;
  const physical = nets.filter(n => n.iface !== 'lo');
  const df = await run('df', ['-P', '-B1'], 8000);
  const disks = core.parseDf(df.out);
  const diskPercent = core.rootDiskPercent(disks); // null = unavailable, never 0
  let batteryPercent = null, charging = false, tempC = null;
  try {
    for (const name of await fsp.readdir('/sys/class/power_supply')) {
      const base = `/sys/class/power_supply/${name}`;
      if ((await readText(`${base}/type`)).trim() !== 'Battery') continue;
      const cap = core.parseSysfsNumber(await readText(`${base}/capacity`));
      batteryPercent = cap != null && cap >= 0 && cap <= 100 ? cap : null;
      charging = /Charging|Full/.test(await readText(`${base}/status`));
    }
  } catch {}
  try {
    for (const name of await fsp.readdir('/sys/class/thermal')) {
      if (!name.startsWith('thermal_zone')) continue;
      const v = core.parseThermalMilliC(
        core.parseSysfsNumber(await readText(`/sys/class/thermal/${name}/temp`)));
      if (v != null) tempC = tempC == null ? v : Math.max(tempC, v);
    }
  } catch {}
  const pretty = ((await readText('/etc/os-release')).match(/^PRETTY_NAME="?([^"\n]+)/m) || [])[1] || 'Linux';
  const load = os.loadavg();
  const data = {
    at: now, hostname: os.hostname(), osName: pretty, kernel: os.release(), arch: os.arch(),
    cpuModel: ((os.cpus()[0] || {}).model || 'CPU').slice(0, 120), coresCount: os.cpus().length,
    cpuPercent, cores, memTotal: mem.total, memUsed: mem.used, memAvailable: mem.available,
    memCached: mem.cached, memPercent: mem.percent,
    swapTotal: mem.swapTotal, swapUsed: mem.swapUsed,
    swapPercent: mem.swapTotal ? Math.round(1000 * mem.swapUsed / mem.swapTotal) / 10 : null,
    load, uptimeSec: Math.floor(os.uptime()), disks, diskPercent,
    nets: physical,
    rxRate: physical.length && physical.every(n => n.rxRate != null)
      ? physical.reduce((a, n) => a + n.rxRate, 0) : null,
    txRate: physical.length && physical.every(n => n.txRate != null)
      ? physical.reduce((a, n) => a + n.txRate, 0) : null,
    batteryPercent, charging, tempC, user: os.userInfo().username, uid: process.getuid ? process.getuid() : null,
    scanner: scannerPath() ? 'rust' : 'fallback',
  };
  const hardware = await readHardware();
  data.gpu = hardware.gpu; data.blockDevices = hardware.blockDevices;
  if (!historyClearing) {
    core.recordHistorySample(historyStore,
      { at: now, cpu: cpuPercent, mem: mem.percent, rx: data.rxRate, tx: data.txRate });
    scheduleHistorySave();
  }
  data.health = core.healthScore({ ...data, cores: data.coresCount, load1: load[0] });
  const res = core.evaluateAlerts(data, settings, lastFired, now);
  lastFired = res.lastFired;
  for (const ev of res.events) {
    alertLog.unshift(ev); if (alertLog.length > 100) alertLog.length = 100;
    if (settings.notifications && Notification.isSupported()) {
      try { new Notification({ title: 'MonitorForge alert', body: ev.message }).show(); } catch {}
    }
  }
  data.newAlerts = res.events;
  data.alertLog = alertLog.slice(0, 50);
  return data;
}

async function processesJs() {
  const rows = [];
  let names = [];
  try { names = await fsp.readdir('/proc'); } catch { return rows; }
  const allPids = names.filter(n => /^\d+$/.test(n));
  const pids = allPids.slice(0, 8192);
  processesJs.truncated = allPids.length > pids.length;
  // Bounded concurrency: 8192 pids x 3 files at once would exhaust fds.
  for (let i = 0; i < pids.length; i += 128) {
    await Promise.all(pids.slice(i, i + 128).map(async name => {
      const base = `/proc/${name}`;
      const [stat, status, cmd] = await Promise.all([
        readText(`${base}/stat`), readText(`${base}/status`), readText(`${base}/cmdline`)]);
      const p = core.parseProcStat(stat); if (!p) return;
      const st = core.parseProcStatus(status);
      rows.push({ pid: p.pid, comm: p.comm, state: p.state, ppid: p.ppid,
        ticks: p.utime + p.stime, startTicks: p.startTicks, threads: p.threads,
        rss: st.vmRss || Math.max(0, p.rssPages) * 4096, uid: st.uid,
        cmdline: core.cleanCmdline(cmd) });
    }));
  }
  return rows;
}
function processes() {
  if (!processesInFlight) processesInFlight = processesOnce().finally(() => { processesInFlight = null; });
  return processesInFlight;
}
async function processesOnce() {
  processesJs.truncated = false;
  let rows = null, engine = 'fallback';
  const bin = scannerPath();
  if (bin) {
    const r = await run(bin, [], 15000);
    if (r.code === 0 && r.out.trim()) {
      const parsed = r.out.trim().split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } })
        .filter(x => x && Number.isInteger(x.pid) && x.pid > 0);
      var rustTruncated = parsed.length > 8192;
      parsed.splice(8192);
      if (parsed.length) { rows = parsed; engine = 'rust'; }
    }
  }
  if (!rows) rows = await processesJs();
  const now = Date.now();
  const dt = prevProcAt ? (now - prevProcAt) / 1000 : 0;
  const memTotal = os.totalmem() || 1;
  const nonNeg = v => (Number.isFinite(Number(v)) && Number(v) > 0) ? Number(v) : 0;
  const seen = new Set();
  const uniqueRows = rows.filter(r => !seen.has(r.pid) && seen.add(r.pid));
  const out = uniqueRows.map(r => {
    const comm = String(r.comm || '').slice(0, 128);
    const ticks = nonNeg(r.ticks);
    const uid = (r.uid == null || !Number.isFinite(Number(r.uid)) || Number(r.uid) < 0)
      ? null : Number(r.uid); // Rust scanner reports -1 for unknown uid
    const prev = prevProcTicks.get(r.pid);
    // Reused pid (even with the same comm) is a different process instance:
    // only a matching kernel start time earns a CPU delta, else 0 this sample.
    const startTicks = nonNeg(r.startTicks);
    const knownInstance = core.sameProcessInstance(prev, comm, startTicks);
    const prevTicks = knownInstance ? prev.ticks : ticks;
    return {
      pid: r.pid, comm, startTicks, state: String(r.state || '?').slice(0, 2),
      ppid: nonNeg(r.ppid), threads: nonNeg(r.threads), rss: nonNeg(r.rss),
      uid, cmdline: core.cleanCmdline(typeof r.cmdline === 'string' ? r.cmdline : ''),
      // First sample / new / reused-pid process has no delta yet:
      // unavailable (null), never a fabricated 0%.
      cpuPercent: dt && knownInstance
        ? core.processCpuPercent(prevTicks, ticks, dt) : null,
      memPercent: Math.round(1000 * nonNeg(r.rss) / memTotal) / 10,
      mine: uid != null && process.getuid && uid === process.getuid(),
    };
  });
  const ticksByPid = new Map(uniqueRows.map(r => [r.pid, nonNeg(r.ticks)]));
  prevProcTicks = new Map(out.map(r => [r.pid,
    { ticks: ticksByPid.get(r.pid), comm: r.comm, startTicks: r.startTicks }]));
  prevProcAt = now;
  if (!historyClearing) {
    core.recordProcessSample(historyStore, out, now);
    scheduleHistorySave();
  }
  return { at: now, engine, total: out.length,
    truncated: Boolean(rustTruncated || processesJs.truncated),
    rows: core.sortProcesses(out, 'cpu', -1) };
}

/* Back law (2026-12-17): closing the window asks Stay / Exit first,
   with stronger wording while work is running; a confirmed exit runs
   cleanup and waits for it, leaving no zombie processes. */
function isTrustedSender(event) {
  return !!(win && !win.isDestroyed() && event && event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame);
}
const backLaw = installBackLaw({
  app, dialog, ipcMain, appName: 'MonitorForge', isTrustedSender,
  runningDetail: 'A system tool is still running.',
  getRunning: () => children.size > 0,
  cleanup: async () => {
    await flushHistory();
    await killChildrenAndWait(children);
  },
});
function createWindow() {
  win = new BrowserWindow({
    width: 1220, height: 820, minWidth: 760, minHeight: 560,
    backgroundColor: '#0a0a0c', title: 'MonitorForge',
    icon: path.join(__dirname, 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.removeMenu();
  backLaw.guard(win);
  win.webContents.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  win.webContents.session.setPermissionCheckHandler(() => false);
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (['https://github.com/ARJ-CODEX', 'https://arj-apps.pages.dev', 'https://arj-donate.pages.dev'].includes(url))
      shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('will-attach-webview', e => e.preventDefault());
  win.on('closed', () => { win = null; });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    await loadSettings();
    await loadHistory();
    const handle = (channel, fn) => ipcMain.handle(channel, (event, input) => {
      if (!isTrustedSender(event)) throw new Error('Untrusted IPC sender.');
      return fn(input);
    });
    handle('mf:snapshot', () => snapshot());
    handle('mf:processes', () => processes());
    handle('mf:settings-get', () => settings);
    handle('mf:settings-set', input => saveSettings(input));
    handle('mf:history-range', input => {
      const range = input && input.range;
      if (!Object.prototype.hasOwnProperty.call(core.HISTORY_RANGES, range) || range === 'live')
        return { ok: false, error: 'Invalid history range.' };
      const result = core.historyRange(historyStore, range, Date.now());
      return { ok: true, ...result, notice: historyNotice,
        stored: { minutes: historyStore.minutes.length,
          hourly: historyStore.hourly.length, daily: historyStore.daily.length } };
    });
    handle('mf:top-consumers', () => ({ ok: true,
      ...core.topConsumers(historyStore, Date.now(), 8) }));
    handle('mf:history-clear', async () => {
      // Block recording first, then let in-flight samples settle: none
      // can record after the clear, and the generation counter stops an
      // in-flight autosave of the old history from marking the clear
      // saved (false success) or resurrecting it on restart.
      historyClearing = true;
      let saved = false;
      try {
        await Promise.allSettled([snapshotInFlight, processesInFlight].filter(Boolean));
        historyStore = core.emptyHistoryStore();
        historyNotice = '';
        historyGen += 1;
        historyDirty = true;
        saved = await flushHistory();
      } finally { historyClearing = false; }
      // Honest result: a failed write means the saved copy still exists
      // and would return on restart; never report a false clear.
      return saved ? { ok: true, cleared: true }
        : { ok: false, cleared: false,
            error: 'Saved history could not be deleted (storage error). It may return on restart; free space and clear again.' };
    });
    handle('mf:kill', async input => {
      const rendererPid = win && !win.isDestroyed() ? win.webContents.getOSProcessId() : null;
      const v = core.validateKillRequest(input, process.pid, [rendererPid]);
      if (!v.ok) return { ok: false, error: v.error };
      // PID-reuse guard: the process at this PID must still be the one the
      // user confirmed (same comm) at the moment the signal is sent.
      const current = core.parseProcStat(await readText(`/proc/${v.pid}/stat`));
      if (!current) return { ok: false, error: 'Process no longer exists.' };
      if (current.comm !== input.comm ||
          (Number(input.startTicks) > 0 && current.startTicks !== Number(input.startTicks)))
        return { ok: false, error: 'That PID now belongs to a different process; nothing was sent. Refresh and try again.' };
      try { process.kill(v.pid, v.signal); return { ok: true, pid: v.pid, signal: v.signal }; }
      catch (e) {
        return { ok: false, error: e.code === 'EPERM'
          ? 'Permission denied. This process belongs to another user; MonitorForge does not use administrator rights.'
          : e.code === 'ESRCH' ? 'Process no longer exists.' : String(e.message || e) };
      }
    });
    handle('mf:export', async input => {
      const kind = input && input.kind;
      if (!['csv', 'json'].includes(kind)) return { ok: false, error: 'Invalid export type.' };
      const history = Array.isArray(input.history) ? input.history.slice(0, 5000)
        .filter(h => h && Number.isFinite(h.at) && h.at >= 0 && h.at <= 4102444800000)
        .map(h => ({ at: h.at,
          cpu: core.clamp(h.cpu, 0, 100), mem: core.clamp(h.mem, 0, 100),
          rx: Math.max(0, Number(h.rx) || 0), tx: Math.max(0, Number(h.tx) || 0),
          cpuMax: core.clamp(h.cpuMax != null ? h.cpuMax : h.cpu, 0, 100),
          memMax: core.clamp(h.memMax != null ? h.memMax : h.mem, 0, 100),
          n: Math.min(1000000, Math.max(1, Math.floor(Number(h.n)) || 1)),
          rxMax: Math.max(Math.max(0, Number(h.rx) || 0), Number(h.rxMax) || 0),
          txMax: Math.max(Math.max(0, Number(h.tx) || 0), Number(h.txMax) || 0) })) : [];
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Export MonitorForge history',
        defaultPath: `monitorforge-history.${kind}`,
        filters: [{ name: kind.toUpperCase(), extensions: [kind] }],
      });
      if (canceled || !filePath) return { ok: false, canceled: true };
      const body = kind === 'csv' ? core.historyCsv(history)
        : JSON.stringify({ app: 'MonitorForge', owner: 'A.R.J', exportedAt: new Date().toISOString(), history }, null, 2);
      // Atomic save: a failed/full-disk write must not truncate the file
      // the user chose to overwrite, and failure is reported, not thrown
      // into an unhandled renderer rejection with no message.
      const tmp = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
      try {
        await fsp.writeFile(tmp, body, { encoding: 'utf8', flag: 'wx' });
        await fsp.rename(tmp, filePath);
      } catch (e) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        return { ok: false, error: `Export failed: ${e.message || e}` };
      }
      return { ok: true, filePath };
    });
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}
function killChildren() { for (const c of children) killChildTree(c, 'SIGKILL'); children.clear(); }
app.on('before-quit', killChildren);
app.on('window-all-closed', () => { killChildren(); if (process.platform !== 'darwin') app.quit(); });
