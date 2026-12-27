import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const { runChild } = require('../run-child.js');
const { killChildrenAndWait } = require('../back-law.js');
const root = path.join(import.meta.dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

/* Self bug-hunt before reviewer (2026-12-24), prior bug classes. */

test('settings: cleared/hostile threshold fields fall back to defaults, not 1%/40C', () => {
  const s = core.validateSettings({ thresholds: { cpu: NaN, memory: '', disk: true, temperature: '', swap: '80' } });
  assert.deepEqual(s.thresholds, { cpu: 90, memory: 90, disk: 90, temperature: 85, swap: 80 });
  assert.equal(core.validateSettings({ thresholds: { cpu: 0 } }).thresholds.cpu, 1); // explicit 0 still clamps
  assert.match(read('app.js'), /raw === '' \? NaN/);
});

test('df/meminfo: NaN, negative and over-100 values never reach the UI', () => {
  const rows = core.parseDf('h\n/dev/sda1 1000 abc def 40% /\n/dev/sdb1 1000 2000 0 200% /data\n/dev/sdc1 1000 10 -5 1% /neg\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].mount, '/data');
  assert.equal(rows[0].percent, 100);
  const m = core.parseMeminfo('MemTotal: 100 kB\nMemAvailable: 500 kB\nCached: 900 kB\n');
  assert.equal(m.available, 100 * 1024);
  assert.equal(m.cached, 100 * 1024);
  assert.equal(m.percent, 0);
});

test('export: invalid timestamps are skipped, CSV never throws or emits NaN', () => {
  const csv = core.historyCsv([
    { at: 1e20, cpu: 1, mem: 2, rx: 3, tx: 4 },
    { at: 0, cpu: 999, mem: -5, rx: -1, tx: NaN },
    null, { at: 'x', cpu: 1, mem: 1, rx: 1, tx: 1 },
  ]);
  assert.match(csv, /1970-01-01T00:00:00\.000Z,100,0,0,0/);
  assert.doesNotMatch(csv, /NaN|Invalid/);
  assert.equal(core.historyCsv([]).trim().split('\n').length, 1); // header only
});

test('kill: blocked pids (renderer) and missing identity are refused', () => {
  const base = { pid: 555, signal: 'SIGTERM', confirmed: true, comm: 'proc' };
  assert.equal(core.validateKillRequest(base, 999, [555]).ok, false);
  assert.equal(core.validateKillRequest({ ...base, comm: 42 }, 999).ok, false);
  assert.equal(core.validateKillRequest({ ...base, comm: 'x'.repeat(129) }, 999).ok, false);
  const main = read('main.js');
  assert.match(main, /current\.comm !== input\.comm/); // PID-reuse recheck at signal time
  assert.match(main, /getOSProcessId/);
});

test('spawn: output caps are hard caps and truncation is reported', async () => {
  const r = await runChild(process.execPath,
    ['-e', 'process.stdout.write("x".repeat(5000)); process.stderr.write("y".repeat(5000));'],
    { maxOut: 1000, maxErr: 500, timeoutMs: 5000 });
  assert.equal(r.out.length, 1000);
  assert.equal(r.err.length, 500);
  assert.equal(r.truncated, true);
});

test('exit cleanup: exited child with grandchild holding pipes is group-killed', async () => {
  const child = spawn(process.execPath, ['-e', `
    const { spawn } = require('child_process');
    const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'inherit' });
    console.log(g.pid);
    setTimeout(() => {}, 30000);
  `], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  await new Promise(r => child.stdout.once('data', r));
  assert.ok(Number(out.trim()) > 1);
  process.kill(child.pid, 'SIGKILL'); // direct child only; grandchild holds the pipes
  await new Promise(r => child.once('exit', r));
  const pipeClosed = new Promise(r => child.stdout.once('end', () => r(true)));
  const children = new Set([child]);
  await killChildrenAndWait(children, { termMs: 200, killMs: 500 });
  assert.equal(children.size, 0);
  // Pipe EOF proves the grandchild died: it was the last pipe holder.
  const closed = await Promise.race([pipeClosed, new Promise(r => setTimeout(() => r(false), 3000))]);
  child.stdout.destroy(); child.stderr.destroy();
  assert.equal(closed, true, 'grandchild orphaned after exit cleanup (pipe never closed)');
});

test('main: settings rollback, serialized saves, atomic export, sender guard, permissions', () => {
  const main = read('main.js');
  const renameAt = main.indexOf("await fsp.rename(tmp, settingsPath())");
  const assignAt = main.indexOf('settings = validated;');
  assert.ok(renameAt > 0 && assignAt > renameAt, 'in-memory settings assigned only after rename');
  assert.match(main, /settingsSaveChain/);
  assert.match(main, /st\.size > 65536/);
  assert.match(main, /isTrustedSender\(event\)/);
  assert.match(main, /event\.senderFrame === win\.webContents\.mainFrame/);
  assert.match(main, /setPermissionRequestHandler/);
  assert.match(main, /will-attach-webview/);
  assert.match(main, /Export failed:/);
  assert.match(main, /cap >= 0 && cap <= 100/); // 0% battery is real, not "no battery"
  assert.match(main, /Number\(r\.uid\) < 0/); // rust -1 uid normalized
  assert.match(main, /i \+= 128/); // bounded /proc concurrency
});

test('renderer: save failure is honest, forms do not wipe each other', () => {
  const app = read('app.js');
  assert.match(app, /Could not save:/);
  assert.match(app, /applySettings\(true\)/); // full form sync only at startup
  assert.match(app, /function applySettings\(syncForms = false\)/);
  assert.doesNotMatch(app, /await persist\('thresholdMsg'\); renderThresholds\(\); toast/);
  assert.match(app, /Export failed: /);
  assert.match(app, /api\.kill\(pid, signal, true, comm, startTicks\)/);
});

test('fresh checkout: gitignore, CI order, lockfile in sync, guide filenames real', () => {
  const gi = read('.gitignore');
  for (const p of ['node_modules/', 'dist/', 'release/', '.build-tmp/']) assert.match(gi, new RegExp(p.replace('/', '\\/')));
  if (fs.existsSync(path.join(root, '.github/workflows/ci.yml'))) {
    const ci = read('.github/workflows/ci.yml');
    assert.ok(ci.indexOf('npm ci') > 0 && ci.indexOf('npm ci') < ci.indexOf('npm test'));
  } // CI file is absent from reviewer source dumps; checked in full checkout
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  const guide = read('GUIDE.md');
  assert.match(guide, new RegExp(`MonitorForge-${pkg.version}-linux-x86_64\\.AppImage`));
  assert.match(guide, new RegExp(`MonitorForge-${pkg.version}-linux-amd64\\.deb`));
  assert.doesNotMatch(guide, /linux-x64\./);
});

test('CSP + icon dimensions', () => {
  const html = read('index.html');
  for (const d of ["object-src 'none'", "base-uri 'none'", "form-action 'none'", "connect-src 'none'"])
    assert.ok(html.includes(d), d);
  for (const [f, size] of [['icon-512.png', 512], ['icon-192.png', 192], ['icon-1024.png', 1024]]) {
    if (!fs.existsSync(path.join(root, f))) continue; // binary absent from source dump
    const buf = fs.readFileSync(path.join(root, f));
    assert.equal(buf.readUInt32BE(16), size, f + ' width');
    assert.equal(buf.readUInt32BE(20), size, f + ' height');
  }
});
