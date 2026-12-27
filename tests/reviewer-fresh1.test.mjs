/* Reviewer fresh1 regressions (A.R.J): fabricated zeros, network peak
   loss, clear-history false success, chart time axis, PID-reuse CPU.
   Standards: ISTQB boundary/decision-table, property fuzz on sysfs text. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const root = path.join(import.meta.dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const NOW = new Date(2026, 11, 27, 12, 0, 0).getTime();

test('G1/G2: unreadable sysfs is null, never a fabricated 0', () => {
  for (const bad of ['', '  \n', 'abc', null, undefined, 'NaN', '1e999'])
    assert.equal(core.parseSysfsNumber(bad), null, JSON.stringify(bad));
  assert.equal(core.parseSysfsNumber('0\n'), 0); // a real zero stays zero
  assert.equal(core.parseSysfsNumber(' 87 '), 87);
  // GPU with unreadable busy file: unavailable, not busy 0%
  const [g] = core.sanitizeGpuDevices([{ name: 'card0',
    busyPercent: core.parseSysfsNumber(''), vramUsed: null, vramTotal: null }]);
  assert.equal(g.busyPercent, null);
  assert.equal(g.available, false);
  // fuzz: no input ever yields a number from empty text
  for (let i = 0; i < 500; i++) {
    const s = ' '.repeat(i % 7) + (i % 3 ? '' : '\n');
    assert.equal(core.parseSysfsNumber(s), null);
  }
  const main = read('main.js');
  assert.match(main, /parseSysfsNumber\(await readText\(`\$\{base\}\/capacity`\)\)/);
  assert.doesNotMatch(main, /Number\(\(await readText/);
});

test('G3: disk percent is root-only or null; health/alerts skip null', () => {
  assert.equal(core.rootDiskPercent([]), null);
  assert.equal(core.rootDiskPercent([{ mount: '/home', percent: 55 }]), null);
  assert.equal(core.rootDiskPercent(
    [{ mount: '/home', percent: 55 }, { mount: '/', percent: 42 }]), 42);
  assert.equal(core.rootDiskPercent([{ mount: '/', percent: 0 }]), 0);
  const base = { cpuPercent: 10, memPercent: 10, load1: 0, cores: 4 };
  assert.equal(core.healthScore({ ...base, diskPercent: null }),
    core.healthScore({ ...base, diskPercent: 0 }));
  const alerts = core.evaluateAlerts({ ...base, diskPercent: null, tempC: null,
    swapPercent: 0 }, null, {}, NOW);
  assert.equal(alerts.events.length, 0);
  assert.match(read('app.js'), /diskPercent == null \? 'unavailable'/);
});

test('P1: network peaks survive downsampling and range summary', () => {
  const st = core.emptyHistoryStore();
  for (let i = 0; i < 720; i++) // 12h of minutes -> downsampled for 24h
    core.recordHistorySample(st, { at: NOW - (720 - i) * 60000,
      cpu: 10, mem: 20, rx: i === 300 ? 9000000 : 1000, tx: i === 301 ? 7000000 : 500 });
  const r = core.historyRange(st, '24h', NOW);
  assert.ok(r.points.length <= 360);
  assert.equal(r.peakRx, 9000000);
  assert.equal(r.peakTx, 7000000);
  assert.equal(Math.max(...r.points.map(p => p.rxMax)), 9000000);
  assert.equal(Math.max(...r.points.map(p => p.txMax)), 7000000);
  assert.match(read('app.js'), /h\.rxMax \?\? h\.rx/); // chart scale uses peaks
});

test('H1: clear history reports failure honestly, screen only after success', () => {
  const main = read('main.js'), app = read('app.js');
  assert.match(main, /return saved \? \{ ok: true, cleared: true \}/);
  assert.match(main, /ok: false, cleared: false/);
  assert.doesNotMatch(main, /cleared: !historyDirty/);
  assert.doesNotMatch(app, /overwritten on exit/);
  assert.ok(app.indexOf('res.cleared') < app.indexOf('history = [];'),
    'live samples cleared only after saved clear succeeds');
});

test('H2: chart segments break on time gaps, x is real time', () => {
  const pts = [0, 60, 120, 180, 3600, 3660].map(s => ({ at: NOW + s * 1000 }));
  assert.deepEqual(core.chartSegments(pts), [[0, 1, 2, 3], [4, 5]]);
  assert.deepEqual(core.chartSegments([]), []);
  assert.deepEqual(core.chartSegments([{ at: NOW }]), [[0]]);
  const even = [0, 60, 120, 180].map(s => ({ at: NOW + s * 1000 }));
  assert.deepEqual(core.chartSegments(even), [[0, 1, 2, 3]]);
  const app = read('app.js');
  assert.match(app, /\(p\.at - t0\) \/ \(t1 - t0\)/); // time-scaled x
  assert.doesNotMatch(app, /i \/ \(Math\.max\(1, data\.length - 1\)\)/);
});

test('T1: reused PID with same comm earns no CPU delta', () => {
  const prev = { comm: 'worker', startTicks: 111, ticks: 5000 };
  assert.equal(core.sameProcessInstance(prev, 'worker', 111), true);
  assert.equal(core.sameProcessInstance(prev, 'worker', 222), false); // reused
  assert.equal(core.sameProcessInstance(prev, 'other', 111), false);
  assert.equal(core.sameProcessInstance(prev, 'worker', 0), false); // unknown
  assert.equal(core.sameProcessInstance(null, 'worker', 111), false);
  const main = read('main.js'), app = read('app.js');
  assert.match(main, /sameProcessInstance\(prev, comm, startTicks\)/);
  assert.match(main, /startTicks: p\.startTicks/); // JS scanner
  assert.match(read('rust/src/main.rs'), /startTicks/); // Rust scanner
  assert.match(app, /startTicks \|\| 0/); // series + kill identity
});

test('low: MutationObserver paints only added/changed bars, rAF-batched', () => {
  const app = read('app.js');
  assert.match(app, /requestAnimationFrame/);
  assert.match(app, /attributeFilter: \['data-pct'\]/);
  assert.doesNotMatch(app, /new MutationObserver\(paintBars\)/);
  assert.doesNotMatch(app, /querySelectorAll\('\[data-pct\]'\)\.forEach\(el => \{\n    const v/);
});
