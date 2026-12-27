/* Fresh2 Qwen DO NOT SEND regressions (A.R.J).
   ISTQB boundary/decision-table + state-transition race model. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const root = path.join(import.meta.dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('G1: unreadable VRAM used is null, never fake 0 B', () => {
  const [a, b, c] = core.sanitizeGpuDevices([
    { name: 'card0', busyPercent: 10, vramUsed: null, vramTotal: 8e9 },
    { name: 'card1', busyPercent: null, vramUsed: '', vramTotal: '8000' },
    { name: 'card2', busyPercent: 0, vramUsed: 0, vramTotal: 8e9 }]);
  assert.equal(a.vramUsed, null); assert.equal(a.vramTotal, 8e9);
  assert.equal(b.vramUsed, null); assert.equal(b.vramTotal, null);
  assert.equal(c.vramUsed, 0); // a real measured zero stays zero
  assert.match(read('app.js'), /used unavailable/);
  assert.doesNotMatch(read('app.js'), /fmtBytes\(g\.vramUsed \|\| 0\)/);
});

test('G2: temperature 0 and below zero are shown, implausible is null', () => {
  assert.equal(core.parseThermalMilliC(0), 0);
  assert.equal(core.parseThermalMilliC(-5500), -5.5);
  assert.equal(core.parseThermalMilliC(45000), 45);
  assert.equal(core.parseThermalMilliC(-50000), null);
  assert.equal(core.parseThermalMilliC(200000), null);
  assert.equal(core.parseThermalMilliC(null), null);
  assert.match(read('main.js'), /tempC == null \? v : Math\.max\(tempC, v\)/);
});

test('fake zeros: CPU/RAM/network read failure is unavailable end to end', () => {
  assert.equal(core.cpuPercent(null, null), null);
  assert.equal(core.parseCpuStat('').total, null);
  assert.equal(core.parseMeminfo('').percent, null);
  assert.equal(core.healthScore({ cpuPercent: null, memPercent: 10, load1: 0, cores: 4 }), null);
  assert.equal(core.healthScore({ cpuPercent: 10, memPercent: null, load1: 0, cores: 4 }), null);
  const cur = core.parseNetDev('  eth0: 1000 1 0 0 0 0 0 0 500 1 0 0 0 0 0 0\n');
  assert.equal(core.netRates([], cur, 2)[0].rxRate, null); // no previous sample
  assert.equal(core.netRates(cur, cur, 2)[0].rxRate, 0); // real idle stays 0
  const app = read('app.js'), main = read('main.js');
  assert.match(app, /CPU counters could not be read/);
  assert.match(app, /memory counters could not be read/);
  assert.match(main, /rxRate: null, txRate: null/);
  assert.match(main, /physical\.every\(n => n\.rxRate != null\)/);
  // Unavailable samples never enter history as invented zeros.
  const st = core.emptyHistoryStore();
  core.recordHistorySample(st, { at: Date.now(), cpu: null, mem: 10, rx: 0, tx: 0 });
  core.recordHistorySample(st, { at: Date.now(), cpu: 10, mem: 10, rx: null, tx: 0 });
  assert.equal(st.minutes.length, 0);
});

test('N1: export keeps network peaks in CSV and main-process sanitizer', () => {
  const csv = core.historyCsv([{ at: 0, cpu: 10, mem: 20, rx: 100, tx: 50,
    cpuMax: 90, memMax: 80, rxMax: 9999, txMax: 7777 }]);
  assert.match(csv, /rx_max_bytes_per_sec,tx_max_bytes_per_sec/);
  assert.match(csv, /,9999,7777,1\n$/); // + samples column (fresh3)
  assert.match(read('main.js'), /rxMax: Math\.max/);
  assert.match(read('main.js'), /txMax: Math\.max/);
});

test('H1: clear/autosave race cannot false-succeed or resurrect history', () => {
  const main = read('main.js');
  // Generation guard: an in-flight autosave only clears dirty for its own gen.
  assert.match(main, /const gen = historyGen;/);
  assert.match(main, /if \(historyGen === gen\) historyDirty = false;/);
  // Clear bumps generation, blocks recording while clearing, honest result.
  assert.match(main, /historyClearing = true;/);
  assert.match(main, /historyGen \+= 1;\s*\n\s*historyDirty = true;/);
  assert.match(main, /finally \{ historyClearing = false; \}/);
  assert.equal((main.match(/if \(!historyClearing\)/g) || []).length, 2);
  // State model of the race: autosave(gen1, old) in flight, clear(gen2)
  // queued; autosave completion must not mark gen2 saved.
  let gen = 1, dirty = true;
  const autosaveGen = gen;
  gen += 1; dirty = true; // clear
  if (gen === autosaveGen) dirty = false; // autosave finishes
  assert.equal(dirty, true); // queued clear save still runs
});

test('package-lock present and version-synced for fresh checkout', () => {
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.name, pkg.name);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
});
