/* Persistent history / top consumers / GPU-SMART honesty (A.R.J).
   Standards: ISTQB boundary-value + equivalence partitioning + state
   transition (bucket rollover), property/fuzz corrupt-storage, export
   round-trip, measured performance budget, static UI wiring. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const root = path.join(import.meta.dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const HOUR = 3600e3, DAY = 24 * HOUR;
// Fixed local noon avoids DST/midnight flakiness in daily buckets.
const NOW = new Date(2026, 11, 27, 12, 0, 0).getTime();

test('boundary: bucket starts at minute/hour/local-day edges', () => {
  assert.equal(core.bucketStart(NOW + 59999, 'minutes'), NOW);
  assert.equal(core.bucketStart(NOW + 60000, 'minutes'), NOW + 60000);
  assert.equal(core.bucketStart(NOW + HOUR - 1, 'hourly'), NOW);
  const midnight = new Date(2026, 11, 27, 0, 0, 0).getTime();
  assert.equal(core.bucketStart(NOW, 'daily'), midnight);
  assert.equal(core.bucketStart(midnight - 1, 'daily'),
    new Date(2026, 11, 26, 0, 0, 0).getTime());
});

test('state transition: samples fold, roll over, keep peaks and weighted average', () => {
  const st = core.emptyHistoryStore();
  core.recordHistorySample(st, { at: NOW, cpu: 10, mem: 20, rx: 100, tx: 50 });
  core.recordHistorySample(st, { at: NOW + 30000, cpu: 100, mem: 90, rx: 900, tx: 50 });
  assert.equal(st.minutes.length, 1);
  assert.equal(st.minutes[0].n, 2);
  assert.equal(st.minutes[0].cpu, 55);
  assert.equal(st.minutes[0].cpuMax, 100, 'spike peak survives averaging');
  core.recordHistorySample(st, { at: NOW + 61000, cpu: 0, mem: 0, rx: 0, tx: 0 });
  assert.equal(st.minutes.length, 2, 'minute rollover opens a new bucket');
  assert.equal(st.hourly.length, 1);
  assert.equal(st.daily.length, 1);
  assert.equal(st.daily[0].n, 3);
});

test('equivalence: invalid samples are ignored, extreme values clamped', () => {
  const st = core.emptyHistoryStore();
  for (const bad of [null, {}, { at: NaN }, { at: -5 }, { at: 'x' }])
    core.recordHistorySample(st, bad);
  assert.equal(st.minutes.length, 0);
  core.recordHistorySample(st, { at: NOW, cpu: 9999, mem: -50, rx: -1, tx: 1e15 });
  assert.equal(st.minutes[0].cpu, 100);
  assert.equal(st.minutes[0].mem, 0);
  assert.equal(st.minutes[0].rx, 0);
  assert.equal(st.minutes[0].tx, 1e12);
  // Non-finite metric = unavailable sample, never recorded as zero.
  core.recordHistorySample(st, { at: NOW + 60000, cpu: 10, mem: 10, rx: 0, tx: Infinity });
  assert.equal(st.minutes.length, 1);
});

test('retention caps: a simulated year stays bounded and small', () => {
  const st = core.emptyHistoryStore();
  for (let d = 400; d >= 0; d--)
    core.recordHistorySample(st, { at: NOW - d * DAY, cpu: 50, mem: 50, rx: 1, tx: 1 });
  assert.ok(st.daily.length <= core.HISTORY_LIMITS.daily, 'daily cap');
  assert.ok(st.hourly.length <= core.HISTORY_LIMITS.hourly, 'hourly cap');
  assert.ok(st.minutes.length <= core.HISTORY_LIMITS.minutes, 'minute cap');
  const bytes = Buffer.byteLength(JSON.stringify(st));
  assert.ok(bytes < 512 * 1024, `store ${bytes} bytes must stay light`);
});

test('range picker data: each range reads its tier, unknown range refused', () => {
  const st = core.emptyHistoryStore();
  for (let h = 200; h >= 0; h--)
    core.recordHistorySample(st, { at: NOW - h * HOUR, cpu: h % 100, mem: 40, rx: 10, tx: 5 });
  assert.equal(core.historyRange(st, '1h', NOW).tier, 'minutes');
  assert.equal(core.historyRange(st, '24h', NOW).tier, 'minutes');
  assert.equal(core.historyRange(st, '7d', NOW).tier, 'hourly');
  assert.equal(core.historyRange(st, '30d', NOW).tier, 'daily');
  assert.equal(core.historyRange(st, '1y', NOW).tier, 'daily');
  assert.equal(core.historyRange(st, 'live', NOW), null);
  assert.equal(core.historyRange(st, '__proto__', NOW), null);
  const week = core.historyRange(st, '7d', NOW);
  assert.ok(week.samples >= 168 && week.peakCpu >= week.avgCpu);
  assert.ok(week.points.length <= core.HISTORY_LIMITS.maxPoints);
});

test('downsample: point cap holds, peaks and weights preserved', () => {
  const pts = Array.from({ length: 1440 }, (_, i) => ({
    at: NOW + i * 60000, n: 30, cpu: 10, mem: 20, rx: 100, tx: 50,
    cpuMax: i === 777 ? 100 : 10, memMax: 20 }));
  const out = core.downsamplePoints(pts);
  assert.ok(out.length <= 360);
  assert.equal(Math.max(...out.map(p => p.cpuMax)), 100, 'peak not averaged away');
  assert.equal(out.reduce((a, p) => a + p.n, 0), 1440 * 30);
});

test('restart round-trip: serialize, sanitize, ranges identical', () => {
  const st = core.emptyHistoryStore();
  for (let i = 0; i < 500; i++)
    core.recordHistorySample(st, { at: NOW - i * 60000, cpu: i % 97, mem: 33, rx: i, tx: i });
  for (let i = 0; i < 30; i++)
    core.recordProcessSample(st, [{ comm: 'app', cpuPercent: 25, rss: 1000 }], NOW - i * 60000);
  const revived = core.sanitizeHistoryStore(JSON.parse(JSON.stringify(st)), NOW);
  assert.deepEqual(core.historyRange(revived, '24h', NOW).points,
    core.historyRange(st, '24h', NOW).points);
  assert.deepEqual(core.topConsumers(revived, NOW), core.topConsumers(st, NOW));
});

test('fuzz: corrupt/hostile storage never throws, output always bounded', () => {
  let seed = 123456789;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const junk = () => [null, undefined, NaN, Infinity, -1, 1e30, 'x', [], {},
    { at: 'y' }, { at: NOW, n: -3, cpu: 'a', mem: [], rx: null, tx: {} },
    { at: NOW + 10 * DAY, n: 5, cpu: 50, mem: 50, rx: 1, tx: 1 },
    { at: NOW, n: 5, cpu: 5000, mem: -9, rx: -1, tx: 1e20 }][Math.floor(rnd() * 13)];
  for (let i = 0; i < 500; i++) {
    const input = { minutes: Array.from({ length: 50 }, junk),
      hourly: Array.from({ length: 50 }, junk),
      daily: Array.from({ length: 50 }, junk),
      procMinutes: Array.from({ length: 50 }, () => ({
        at: junk(), samples: junk(),
        top: Array.from({ length: 30 }, () => ({ comm: junk(), cpuSum: junk(), rssMax: junk() })) })) };
    const st = core.sanitizeHistoryStore(input, NOW);
    for (const tier of ['minutes', 'hourly', 'daily']) {
      assert.ok(st[tier].length <= core.HISTORY_LIMITS[tier]);
      for (const b of st[tier]) {
        assert.ok(b.cpu >= 0 && b.cpu <= 100 && b.cpuMax >= b.cpu);
        assert.ok(Number.isFinite(b.rx) && b.rx >= 0);
      }
    }
    assert.ok(st.procMinutes.length <= core.HISTORY_LIMITS.procMinutes);
    core.topConsumers(st, NOW);
    core.historyRange(st, '7d', NOW);
  }
  for (const bad of [null, 42, 'text', [], { minutes: 'no' }])
    assert.deepEqual(core.sanitizeHistoryStore(bad, NOW).minutes, []);
});

test('top consumers: steady load outranks a one-minute burst', () => {
  const st = core.emptyHistoryStore();
  for (let m = 59; m >= 0; m--) {
    const rows = [{ comm: 'steady', cpuPercent: 50, rss: 2000 }];
    if (m === 0) rows.push({ comm: 'burst', cpuPercent: 100, rss: 9000 });
    core.recordProcessSample(st, rows, NOW - m * 60000);
  }
  const { consumers, samples, minutes } = core.topConsumers(st, NOW);
  assert.equal(samples, 60); assert.equal(minutes, 60);
  assert.equal(consumers[0].comm, 'steady');
  assert.equal(consumers[0].avgCpu, 50);
  assert.equal(consumers[1].comm, 'burst');
  assert.ok(consumers[1].avgCpu < 2, 'burst averaged over the hour');
  assert.equal(consumers[1].peakRss, 9000);
  // Older than an hour no longer counts.
  assert.equal(core.topConsumers(st, NOW + 2 * HOUR).consumers.length, 0);
});

test('top consumers: same-name processes merge, RTL names kept faithfully', () => {
  const st = core.emptyHistoryStore();
  const rtl = 'برنامه-من';
  core.recordProcessSample(st, [
    { comm: rtl, cpuPercent: 10, rss: 100 },
    { comm: rtl, cpuPercent: 15, rss: 300 },
    { comm: 'bad\x07name', cpuPercent: 1, rss: 1 }], NOW);
  const { consumers } = core.topConsumers(st, NOW);
  assert.equal(consumers[0].comm, rtl);
  assert.equal(consumers[0].avgCpu, 25);
  assert.equal(consumers[0].peakRss, 300);
  assert.ok(!consumers.some(c => c.comm.includes('\x07')), 'control chars stripped');
});

test('GPU/SMART honesty: exposed values sanitized, absent stays unavailable', () => {
  const [a, b] = core.sanitizeGpuDevices([
    { name: 'card0', busyPercent: 150, vramUsed: 999, vramTotal: 100 },
    { name: 'card1', busyPercent: null, vramUsed: null, vramTotal: null }]);
  assert.equal(a.busyPercent, 100); assert.equal(a.vramUsed, 100);
  assert.equal(a.available, true);
  assert.equal(b.available, false); assert.equal(b.busyPercent, null);
  const blocks = core.sanitizeBlockDevices([
    { name: 'nvme0n1', model: 'Fast SSD', sizeBytes: 512e9, rotational: false },
    { name: 'loop0', model: '', sizeBytes: 1, rotational: null }]);
  assert.equal(blocks.length, 1, 'loop devices excluded');
  assert.equal(blocks[0].smartAvailable, false, 'SMART never invented');
});

test('export round-trip: CSV carries averages and peaks, JSON parses back', () => {
  const st = core.emptyHistoryStore();
  for (let h = 10; h >= 0; h--)
    core.recordHistorySample(st, { at: NOW - h * HOUR, cpu: 20, mem: 30, rx: 7, tx: 3 });
  core.recordHistorySample(st, { at: NOW, cpu: 100, mem: 99, rx: 7, tx: 3 });
  const points = core.historyRange(st, '24h', NOW).points;
  const csv = core.historyCsv(points);
  const lines = csv.trim().split('\n');
  assert.match(lines[0], /cpu_max_percent,memory_max_percent,rx_max_bytes_per_sec,tx_max_bytes_per_sec,samples$/);
  assert.equal(lines.length, points.length + 1);
  assert.ok(lines.some(l => /,100,99,7,3,\d+$/.test(l)), 'peaks + samples exported');
  const json = JSON.parse(JSON.stringify({ history: points }));
  assert.equal(json.history.length, points.length);
  assert.equal(json.history.at(-1).cpuMax, 100);
});

test('performance budget: recording + range + top consumers stay cheap', () => {
  const st = core.emptyHistoryStore();
  const rows = Array.from({ length: 500 }, (_, i) =>
    ({ comm: 'proc' + i, cpuPercent: i % 80, rss: i * 1024 }));
  const t0 = performance.now();
  for (let i = 0; i < 2000; i++) {
    core.recordHistorySample(st, { at: NOW - i * 2000, cpu: 50, mem: 50, rx: 1, tx: 1 });
    core.recordProcessSample(st, rows, NOW - i * 2000);
  }
  core.historyRange(st, '24h', NOW);
  core.topConsumers(st, NOW);
  const ms = performance.now() - t0;
  assert.ok(ms < 3000, `2000 samples took ${ms.toFixed(0)}ms (budget 3000ms)`);
});

test('UI wiring: range picker, sparklines, consumers, GPU/SMART, bidi, pill', () => {
  const html = read('index.html'), app = read('app.js'),
    main = read('main.js'), preload = read('preload.js'), css = read('style.css');
  for (const v of ['live', '1h', '24h', '7d', '30d', '90d', '1y'])
    assert.ok(html.includes(`value="${v}"`), 'range option ' + v);
  assert.match(html, /id="topConsumers"/);
  assert.match(html, /id="gpuList"/); assert.match(html, /id="smartList"/);
  assert.match(app, /sparkCpu/); assert.match(app, /recordProcSeries/);
  assert.match(app, /dir="auto"/, 'bidi-safe data text');
  assert.match(css, /\.bidi\{unicode-bidi:plaintext/);
  assert.match(css, /^\.pill\{/m, 'owner pill styling present');
  assert.doesNotMatch(css, /\.footer bar/, 'mangled pill selector gone');
  for (const ch of ['mf:history-range', 'mf:top-consumers', 'mf:history-clear'])
    assert.ok(main.includes(ch) && preload.includes(ch), ch + ' wired');
  assert.match(main, /history\.json/);
  assert.match(main, /corrupt-/, 'corrupt history quarantined, not destroyed');
  assert.match(main, /flushHistory\(\)/, 'exit flushes history');
  assert.doesNotMatch(main, /smartctl|nvidia-smi/, 'no privileged/helper GPU-SMART spawn');
  assert.doesNotMatch(html + app, /By A\.R\.J/, 'no By A.R.J text');
});
