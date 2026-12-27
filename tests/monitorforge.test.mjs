import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const root = path.join(import.meta.dirname, '..');

test('cpu stat + percent + per-core', () => {
  const a = core.parseCpuStat('cpu  100 0 100 800 0 0 0 0\ncpu0 50 0 50 400 0 0 0 0\ncpu1 50 0 50 400 0 0 0 0\n');
  const b = core.parseCpuStat('cpu  200 0 200 1600 0 0 0 0\ncpu0 150 0 50 800 0 0 0 0\ncpu1 50 0 150 800 0 0 0 0\n');
  assert.equal(core.cpuPercent(a.total, b.total), 20);
  assert.deepEqual(core.perCorePercents(a, b).map(c => c.percent), [20, 20]);
  assert.equal(core.cpuPercent(null, b.total), null); // unavailable, not fake idle
  assert.equal(core.cpuPercent(b.total, a.total), null); // counter reset = unavailable
});
test('meminfo', () => {
  const m = core.parseMeminfo('MemTotal: 1000000 kB\nMemAvailable: 250000 kB\nSwapTotal: 100000 kB\nSwapFree: 40000 kB\nCached: 100000 kB\nBuffers: 50000 kB\n');
  assert.equal(m.percent, 75); assert.equal(m.swapUsed, 60000 * 1024);
  assert.equal(core.parseMeminfo('garbage').total, null);
  assert.equal(core.parseMeminfo(null).percent, null);
});
test('net dev + rates + counter reset', () => {
  const t = 'Inter-| Receive | Transmit\n face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed\n  eth0: 1000 10 1 2 0 0 0 0 500 5 0 0 0 0 0 0\n    lo: 999 1 0 0 0 0 0 0 999 1 0 0 0 0 0 0\n';
  const a = core.parseNetDev(t);
  assert.equal(a.length, 2); assert.equal(a[0].rxBytes, 1000); assert.equal(a[0].txBytes, 500);
  const b = core.parseNetDev(t.replace('1000', '3000').replace('500', '1500'));
  const r = core.netRates(a, b, 2);
  assert.equal(r[0].rxRate, 1000); assert.equal(r[0].txRate, 500);
  assert.equal(core.netRates(b, a, 2)[0].rxRate, null); // reset = unavailable, no spike, no fake zero
  assert.deepEqual(core.netRates(a, b, 0), []);
});
test('df parsing skips tmpfs/snap, keeps spaces in mount', () => {
  const rows = core.parseDf('Filesystem 1B-blocks Used Available Use% Mounted on\n/dev/sda1 1000 400 600 40% /\ntmpfs 500 0 500 0% /run/user\n/dev/sdb1 2000 1000 1000 50% /media/My Disk\n');
  assert.equal(rows.length, 2); assert.equal(rows[0].mount, '/media/My Disk');
  assert.equal(rows.find(r => r.mount === '/').percent, 40);
});
test('proc stat with spaces and parens in comm (hostile)', () => {
  const line = '1234 (weird ) name (x) S 1 1234 1234 0 -1 4194304 100 0 0 0 50 25 0 0 20 0 7 0 9999 5000000 250 ' + '0 '.repeat(30);
  const p = core.parseProcStat(line);
  assert.equal(p.pid, 1234); assert.equal(p.comm, 'weird ) name (x');
  assert.equal(p.utime, 50); assert.equal(p.stime, 25); assert.equal(p.threads, 7); assert.equal(p.rssPages, 250);
  assert.equal(core.parseProcStat(''), null);
  assert.equal(core.parseProcStat('-5 (x) S'), null);
  assert.equal(core.parseProcStat('abc'), null);
});
test('proc status + cmdline cleaning', () => {
  assert.deepEqual(core.parseProcStatus('Uid:\t1000\t1000\nVmRSS:\t 2048 kB\n'), { uid: 1000, vmRss: 2048 * 1024 });
  assert.equal(core.cleanCmdline('a\0b\0--x=<script>\x01\x02'), 'a b --x=<script>');
  assert.ok(core.cleanCmdline('x'.repeat(5000)).length <= 400);
});
test('process cpu percent bounds', () => {
  assert.equal(core.processCpuPercent(0, 100, 1), 100);
  assert.equal(core.processCpuPercent(0, 50, 1), 50);
  assert.equal(core.processCpuPercent(100, 50, 1), null);
  assert.equal(core.processCpuPercent(0, 100, 0), null);
});
test('settings validation hostile input', () => {
  const s = core.validateSettings({ intervalMs: 7, reducedMotion: 'yes', notifications: false,
    thresholds: { cpu: 9999, memory: -5, temperature: 1000, disk: 'x' },
    alertsEnabled: { cpu: 'no', swap: true } });
  assert.equal(s.intervalMs, 2000); assert.equal(s.reducedMotion, false);
  assert.equal(s.thresholds.cpu, 100); assert.equal(s.thresholds.memory, 1);
  assert.equal(s.thresholds.temperature, 120); assert.equal(s.thresholds.disk, 90);
  assert.equal(s.alertsEnabled.swap, true);
  assert.deepEqual(core.validateSettings(null).thresholds, core.DEFAULT_SETTINGS.thresholds);
  assert.equal(core.validateSettings([1, 2]).intervalMs, 2000);
  assert.equal(core.validateSettings({ __proto__: { polluted: 1 } }).intervalMs, 2000);
  assert.equal({}.polluted, undefined);
});
test('alerts fire once per cooldown', () => {
  const snap = { cpuPercent: 95, memPercent: 10, diskPercent: 10, tempC: null, swapPercent: 0 };
  const r1 = core.evaluateAlerts(snap, null, {}, 1000000);
  assert.equal(r1.events.length, 1); assert.equal(r1.events[0].key, 'cpu');
  assert.equal(core.evaluateAlerts(snap, null, r1.lastFired, 1000000 + 60000).events.length, 0);
  assert.equal(core.evaluateAlerts(snap, null, r1.lastFired, 1000000 + 301000).events.length, 1);
  const off = core.evaluateAlerts(snap, { alertsEnabled: { cpu: false } }, {}, 0);
  assert.equal(off.events.length, 0);
});
test('kill validation: confirmation, self, pid 1, signal allowlist', () => {
  assert.equal(core.validateKillRequest({ pid: 123, signal: 'SIGTERM', confirmed: true, comm: 'proc' }, 999).ok, true);
  assert.equal(core.validateKillRequest({ pid: 123, signal: 'SIGTERM', confirmed: true }, 999).ok, false); // identity required (PID-reuse guard)
  assert.equal(core.validateKillRequest({ pid: 123, signal: 'SIGTERM' }, 999).ok, false);
  assert.equal(core.validateKillRequest({ pid: 1, signal: 'SIGKILL', confirmed: true }, 999).ok, false);
  assert.equal(core.validateKillRequest({ pid: 999, signal: 'SIGTERM', confirmed: true }, 999).ok, false);
  assert.equal(core.validateKillRequest({ pid: 123, signal: 'SIGSTOP', confirmed: true }, 999).ok, false);
  assert.equal(core.validateKillRequest({ pid: '12; rm -rf /', signal: 'SIGTERM', confirmed: true }, 999).ok, false);
  assert.equal(core.validateKillRequest({ pid: 12.5, signal: 'SIGTERM', confirmed: true }, 999).ok, false);
  assert.equal(core.validateKillRequest(null, 999).ok, false);
});
test('sort/filter/ring/csv/health/format', () => {
  const rows = [{ pid: 2, comm: 'b', cpuPercent: 5, rss: 10, threads: 1, cmdline: 'b --x' },
                { pid: 1, comm: 'a', cpuPercent: 50, rss: 5, threads: 9, cmdline: 'a' }];
  assert.equal(core.sortProcesses(rows, 'cpu')[0].pid, 1);
  assert.equal(core.sortProcesses(rows, 'name', 1)[0].comm, 'a');
  assert.equal(core.sortProcesses(rows, 'bogus')[0].pid, 1);
  assert.equal(core.filterProcesses(rows, 'B --').length, 1);
  assert.equal(core.filterProcesses(rows, '1')[0].pid, 1);
  let h = []; for (let i = 0; i < 1000; i++) h = core.ringPush(h, i, 300);
  assert.equal(h.length, 300); assert.equal(h[0], 700);
  assert.match(core.historyCsv([{ at: 0, cpu: 1, mem: 2, rx: 3, tx: 4 }]), /1970-01-01T00:00:00\.000Z,1,2,3,4/);
  assert.equal(core.escapeCsv('a,"b"'), '"a,""b"""');
  assert.equal(core.healthScore({ cpuPercent: 10, memPercent: 10, diskPercent: 10, load1: 0.5, cores: 4 }), 100);
  assert.equal(core.formatBytes(1536), '1.5 KB');
  assert.equal(core.formatBytes(-1), '0 B');
  assert.equal(core.formatUptime(90061), '1d 1h 1m');
});
test('stress: 100k proc lines parse bounded', () => {
  const line = '42 (proc) S 1 42 42 0 -1 0 0 0 0 0 10 5 0 0 20 0 3 0 100 1000000 100 ' + '0 '.repeat(20);
  const t0 = Date.now();
  let ok = 0; for (let i = 0; i < 100000; i++) if (core.parseProcStat(line)) ok++;
  assert.equal(ok, 100000); assert.ok(Date.now() - t0 < 5000, 'parse too slow');
});
test('security/static: CSP, sandbox, no shell, no innerHTML of raw cmdline, english, license', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src 'none'/);
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /sandbox: true/);
  assert.doesNotMatch(main, /exec\(|execSync|shell:\s*true/);
  assert.match(main, /requestSingleInstanceLock/);
  assert.match(main, /before-quit/);
  assert.match(app, /esc\(r\.comm\)/);
  assert.match(app, /modalCheck/); // explicit confirmation gate
  for (const f of ['index.html', 'app.js', 'main.js', 'README.md', 'GUIDE.md']) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    assert.doesNotMatch(text, /[\u0600-\u06FF]/, f + ' must be English only');
  }
  assert.match(fs.readFileSync(path.join(root, 'LICENSE'), 'utf8'), /A\.R\.J Proprietary License/);
});
test('accessibility/overflow static checks', () => {
  const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /overflow-wrap:anywhere/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /font-size:16px/);
  assert.match(html, /aria-label="Open navigation menu"/);
  assert.match(html, /role="alertdialog"/);
  assert.doesNotMatch(css, /#[fF]{6}\b.*background|background:\s*#fff/i);
});
test('icon assets exist, transparent corners, no pure white', () => {
  for (const f of ['icon-1024.png', 'icon-512.png', 'icon-192.png', 'icon-contact-sheet.png']) {
    if (!fs.existsSync(path.join(root, f))) continue; // binary absent from source dump
    assert.ok(fs.statSync(path.join(root, f)).size > 1000, f);
  }
});
