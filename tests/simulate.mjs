// Real-usage simulation: real load, many processes, alerts, kill flow, history, overhead.
// Run: node tests/simulate.mjs   (spawns and cleans up its own load processes)
import fs from 'node:fs'; import fsp from 'node:fs/promises'; import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
const core = createRequire(import.meta.url)('../core.js');
const results = []; const check = (name, ok, detail='') => { results.push({name, ok, detail}); console.log(`${ok?'PASS':'FAIL'} ${name} ${detail}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const children = [];
function spawnLoad(args) { const c = spawn('node', ['-e', args], { stdio: 'ignore' }); children.push(c); return c; }

async function sample(prev) {
  const cpu = core.parseCpuStat(await fsp.readFile('/proc/stat','utf8'));
  const mem = core.parseMeminfo(await fsp.readFile('/proc/meminfo','utf8'));
  const net = core.parseNetDev(await fsp.readFile('/proc/net/dev','utf8'));
  const now = Date.now();
  const nets = prev ? core.netRates(prev.net, net, (now-prev.at)/1000) : net.map(r=>({...r,rxRate:0,txRate:0}));
  return { at: now, cpu, net,
    cpuPercent: prev ? core.cpuPercent(prev.cpu.total, cpu.total) : 0,
    memPercent: mem.percent, memUsed: mem.used,
    rxRate: nets.filter(n=>n.iface!=='lo').reduce((a,n)=>a+n.rxRate,0),
    txRate: nets.filter(n=>n.iface!=='lo').reduce((a,n)=>a+n.txRate,0) };
}
function rustProcs() {
  const r = spawnSync(new URL('../bin/monitorforge-proc', import.meta.url).pathname, [], { encoding:'utf8' });
  return r.stdout.trim().split('\n').filter(Boolean).map(l=>JSON.parse(l));
}

const t0 = Date.now();
const rss0 = process.memoryUsage().rss;
// 1) Many processes + CPU/memory/disk load
const spinners = [];
for (let i=0;i<Math.min(4, os.cpus().length);i++) spinners.push(spawnLoad('const e=Date.now()+25000; while(Date.now()<e){Math.sqrt(Math.random()*1e9)}'));
const memHog = spawnLoad('const a=[]; for(let i=0;i<24;i++) a.push(Buffer.alloc(8*1024*1024,1)); setTimeout(()=>{},25000)');
const sleepers = [];
for (let i=0;i<60;i++) sleepers.push(spawnLoad('setTimeout(()=>{},25000)'));
const diskFile = '/tmp/monitorforge-sim-disk.bin';
const diskLoad = spawnLoad(`const fs=require('fs');const b=Buffer.alloc(1024*1024,7);const fd=fs.openSync('${diskFile}','w');for(let i=0;i<64;i++)fs.writeSync(fd,b);fs.fsyncSync(fd);setTimeout(()=>{},20000)`);
await sleep(1500);
let prev = await sample(null);
let history = [], peakCpu = 0, lastFired = {}, alertEvents = [];
const settings = core.validateSettings({ thresholds:{cpu:30,memory:1,disk:1,temperature:120,swap:100},
  alertsEnabled:{cpu:true,memory:true,disk:true,temperature:false,swap:false} });
// 2) Long monitoring session: 20 samples at 500ms under load, history + alerts
const sampleTimes = [];
for (let i=0;i<20;i++) {
  const s0 = performance.now();
  const s = await sample(prev); prev = s;
  const procs = rustProcs();
  sampleTimes.push(performance.now()-s0);
  peakCpu = Math.max(peakCpu, s.cpuPercent);
  history = core.ringPush(history, {at:s.at,cpu:s.cpuPercent,mem:s.memPercent,rx:s.rxRate,tx:s.txRate}, 300);
  const diskPct = 50;
  const r = core.evaluateAlerts({cpuPercent:s.cpuPercent,memPercent:s.memPercent,diskPercent:diskPct,tempC:null,swapPercent:0},
    settings, lastFired, s.at);
  lastFired = r.lastFired; alertEvents.push(...r.events);
  if (i===5) check('many processes visible', procs.length >= 60, `count=${procs.length}`);
  if (i===5) {
    const spinner = procs.find(p=>spinners.some(c=>c.pid===p.pid));
    check('spinner process found with RSS/threads', !!spinner && spinner.rss>0, spinner?`pid=${spinner.pid} rss=${spinner.rss}`:'missing');
    const sorted = core.sortProcesses(procs.map(p=>({...p,cpuPercent:0})),'memory');
    check('sort by memory puts hog near top', sorted.slice(0,8).some(p=>p.pid===memHog.pid),
      `top=${sorted.slice(0,3).map(p=>p.pid+':'+Math.round(p.rss/1048576)+'MB').join(',')}`);
  }
  await sleep(500);
}
check('CPU load detected', peakCpu > 25, `peakCpu=${peakCpu}%`);
check('history accumulated', history.length===20, `n=${history.length}`);
check('alerts fired under load (cooldown respected)', alertEvents.length>=1 && alertEvents.length<=3,
  `events=${alertEvents.map(e=>e.key).join(',')}`);
const csv = core.historyCsv(history);
check('CSV export shape', csv.split('\n').length===22 && csv.startsWith('timestamp_iso,'), `bytes=${csv.length}`);
// 3) Kill confirmation flow on a real sacrificial process
const victim = spawnLoad('setTimeout(()=>{},30000)');
await sleep(300);
const noConfirm = core.validateKillRequest({pid:victim.pid,signal:'SIGTERM'}, process.pid);
check('kill without confirmation refused', !noConfirm.ok);
let alive = true; try { process.kill(victim.pid, 0); } catch { alive=false; }
check('victim still alive after refused kill', alive);
const okReq = core.validateKillRequest({pid:victim.pid,signal:'SIGTERM',confirmed:true,comm:'node'}, process.pid);
if (okReq.ok) process.kill(okReq.pid, okReq.signal);
await sleep(500);
alive = true; try { process.kill(victim.pid, 0); } catch { alive=false; }
check('confirmed SIGTERM ended victim', !alive);
// SIGKILL path
const victim2 = spawnLoad('process.on("SIGTERM",()=>{}); setTimeout(()=>{},30000)');
await sleep(2000); // handler must be installed before SIGTERM under load
process.kill(victim2.pid,'SIGTERM'); await sleep(400);
alive = true; try { process.kill(victim2.pid,0); } catch { alive=false; }
check('SIGTERM-ignoring process survives SIGTERM', alive);
const k2 = core.validateKillRequest({pid:victim2.pid,signal:'SIGKILL',confirmed:true,comm:'node'}, process.pid);
if (k2.ok) { try { process.kill(k2.pid, k2.signal); } catch {} }
await sleep(500);
alive = true; try { process.kill(victim2.pid,0); } catch { alive=false; }
check('confirmed SIGKILL ended stubborn victim', !alive);
// 4) Cleanup all load, verify no zombies/orphans of ours remain
for (const c of children) { try { c.kill('SIGKILL'); } catch {} }
await sleep(800);
let remaining = 0;
for (const c of children) { try { process.kill(c.pid,0); remaining++; } catch {} }
check('no load processes remain after cleanup', remaining===0, `remaining=${remaining}`);
try { fs.unlinkSync(diskFile); } catch {}
const avgSample = sampleTimes.reduce((a,b)=>a+b,0)/sampleTimes.length;
const rss1 = process.memoryUsage().rss;
console.log(JSON.stringify({ durationSec:+((Date.now()-t0)/1000).toFixed(1), peakCpu,
  avgSampleMs:+avgSample.toFixed(2), maxSampleMs:+Math.max(...sampleTimes).toFixed(2),
  simRssMB:+(rss1/1048576).toFixed(1), rssGrowthMB:+((rss1-rss0)/1048576).toFixed(1),
  alerts: alertEvents.length, history: history.length }, null, 2));
const failed = results.filter(r=>!r.ok);
console.log(failed.length ? `SIMULATION FAILED: ${failed.map(f=>f.name).join('; ')}` : 'SIMULATION ALL PASS');
process.exit(failed.length ? 1 : 0);
