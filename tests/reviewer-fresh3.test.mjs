/* Fresh3 Qwen DO NOT SEND regressions (A.R.J).
   ISTQB boundary/decision-table: unavailable vs real measured zero. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const root = path.join(import.meta.dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('N1: per-interface null network rate renders unavailable, not 0 B/s', () => {
  const cur = core.parseNetDev('  eth0: 1000 1 0 0 0 0 0 0 500 1 0 0 0 0 0 0\n');
  assert.equal(core.netRates([], cur, 2)[0].rxRate, null);
  const app = read('app.js');
  assert.match(app, /fmtRateOr\(n\.rxRate\)/);
  assert.match(app, /fmtRateOr\(n\.txRate\)/);
  assert.doesNotMatch(app, /fmtRate\(n\.rxRate\)/);
});

test('N2: first/new-process CPU sample is unavailable, never fake 0%', () => {
  assert.equal(core.processCpuPercent(0, 100, 0), null);   // no interval
  assert.equal(core.processCpuPercent(100, 50, 1), null);  // counter reset
  assert.equal(core.processCpuPercent(50, 50, 1), 0);      // real idle stays 0
  const main = read('main.js'), app = read('app.js');
  assert.match(main, /dt && knownInstance/);
  assert.match(main, /cpuPercent: dt && knownInstance[\s\S]*?: null,/);
  assert.match(app, /r\.cpuPercent == null \? 'unavailable'/);
  // Unknown CPU never enters top-consumer history as a recorded zero.
  const st = core.emptyHistoryStore();
  core.recordProcessSample(st, [{ comm: 'new', cpuPercent: null, rss: 10 }], Date.now());
  assert.equal(st.procMinutes.length, 0);
  core.recordProcessSample(st, [{ comm: 'idle', cpuPercent: 0, rss: 10 }], Date.now());
  assert.equal(st.procMinutes.length, 1);
});

test('N3: swap/cached are null on meminfo failure, real zero swap stays 0', () => {
  for (const bad of ['', 'garbage', null]) {
    const m = core.parseMeminfo(bad);
    assert.equal(m.total, null); assert.equal(m.percent, null);
    assert.equal(m.swapUsed, null); assert.equal(m.swapTotal, null);
    assert.equal(m.cached, null);
  }
  const noSwap = core.parseMeminfo(
    'MemTotal: 1000 kB\nMemAvailable: 500 kB\nCached: 100 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n');
  assert.equal(noSwap.swapTotal, 0); assert.equal(noSwap.swapUsed, 0);
  assert.equal(noSwap.cached, 100 * 1024);
  const noCacheFields = core.parseMeminfo(
    'MemTotal: 1000 kB\nMemAvailable: 500 kB\nSwapTotal: 10 kB\nSwapFree: 5 kB\n');
  assert.equal(noCacheFields.cached, null);
  assert.match(read('app.js'), /swap unavailable/);
  assert.match(read('app.js'), /cached unavailable/);
});

test('export keeps bucket sample count n in CSV and main sanitizer', () => {
  const csv = core.historyCsv([{ at: 0, n: 1800, cpu: 10, mem: 20, rx: 100,
    tx: 50, cpuMax: 90, memMax: 80, rxMax: 9999, txMax: 7777 }]);
  assert.match(csv, /,samples\n/);
  assert.match(csv, /,9999,7777,1800\n$/);
  // Live points without n export as one sample; hostile n is clamped.
  assert.match(core.historyCsv([{ at: 0, cpu: 1, mem: 2, rx: 3, tx: 4 }]), /,1\n$/);
  assert.match(core.historyCsv([{ at: 0, n: 1e12, cpu: 1, mem: 2, rx: 3, tx: 4 }]),
    /,1000000\n$/);
  assert.match(read('main.js'), /n: Math\.min\(1000000, Math\.max\(1, Math\.floor\(Number\(h\.n\)\)/);
});
