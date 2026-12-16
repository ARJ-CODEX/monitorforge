// Rust vs JS process-scan benchmark. Run: node tests/bench.mjs
import fs from 'node:fs'; import fsp from 'node:fs/promises';
import { spawnSync } from 'node:child_process'; import { createRequire } from 'node:module';
const core = createRequire(import.meta.url)('../core.js');
const N = 30;
async function jsScan() {
  const names = (await fsp.readdir('/proc')).filter(n => /^\d+$/.test(n));
  const rows = [];
  await Promise.all(names.map(async name => {
    const base = `/proc/${name}`;
    const read = p => fsp.readFile(p, 'utf8').catch(() => '');
    const [stat, status, cmd] = await Promise.all([read(base+'/stat'), read(base+'/status'), read(base+'/cmdline')]);
    const p = core.parseProcStat(stat); if (!p) return;
    rows.push({ ...p, ...core.parseProcStatus(status), cmdline: core.cleanCmdline(cmd) });
  }));
  return rows;
}
function rustScan() {
  const r = spawnSync(new URL('../bin/monitorforge-proc', import.meta.url).pathname, [], { encoding: 'utf8' });
  return r.stdout.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
}
await jsScan(); rustScan();
let t = performance.now(); let jsRows;
for (let i = 0; i < N; i++) jsRows = await jsScan();
const jsMs = (performance.now() - t) / N;
t = performance.now(); let rustRows;
for (let i = 0; i < N; i++) rustRows = rustScan();
const rustMs = (performance.now() - t) / N;
console.log(JSON.stringify({ runs: N, processes: rustRows.length, jsRows: jsRows.length,
  jsMsPerScan: +jsMs.toFixed(2), rustMsPerScan: +rustMs.toFixed(2),
  speedup: +(jsMs / rustMs).toFixed(2) }, null, 2));
