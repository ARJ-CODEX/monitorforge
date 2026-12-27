'use strict';
/* MonitorForge overflow-audit stub (A.R.J): hostile long labels, paths,
   and oversized numbers so layout can be audited without system access. */
const { contextBridge } = require('electron');
const LONG = 'averylongunbrokenlabelthatmustneveroverflowitsframe0123456789abcdef';
const PATH = '/home/user/' + LONG + '/nested/' + LONG + '/file-name-that-is-very-long.tar.gz';
const HOSTILE = '<script>alert(1)</script>';
const procs = [
  { pid: 4194303, comm: LONG, cmdline: PATH + ' --option=' + LONG, cpuPercent: 1599.9,
    rss: 123456789012, memPercent: 99.9, state: 'R', threads: 99999, uid: 1000, ppid: 1, mine: true },
  { pid: 1234567, comm: HOSTILE, cmdline: '/usr/bin/' + LONG, cpuPercent: 88.8,
    rss: 987654321, memPercent: 12.3, state: 'S', threads: 1234, uid: 0, ppid: 1, mine: false },
  { pid: 42, comm: 'mock-app', cmdline: '/usr/bin/mock', cpuPercent: null,
    rss: 12345678, memPercent: 0.4, state: 'S', threads: 8, uid: 1000, ppid: 1, mine: true },
];
let settings = {
  intervalMs: 10000, reducedMotion: false, notifications: false,
  thresholds: { cpu: 90, memory: 90, disk: 90, temperature: 85, swap: 80 },
  alertsEnabled: { cpu: true, memory: true, disk: true, temperature: true, swap: true },
};
contextBridge.exposeInMainWorld('monitorForge', {
  reportExitState: () => {},
  snapshot: async () => ({
    at: Date.now(), hostname: LONG + '-workstation', osName: 'Ubuntu 24.04.3 LTS ' + LONG,
    scanner: 'rust', cpuPercent: 100, coresCount: 128, load: [123.45, 98.76, 54.32],
    memPercent: 99, memUsed: 123456789012345, memTotal: 987654321098765,
    memCached: 12345678901, diskPercent: 100,
    rxRate: 12345678901, txRate: 9876543210, health: 100,
    uptimeSec: 86400 * 1234 + 3600, tempC: 123, batteryPercent: 100, charging: true,
    cpuModel: 'Mock CPU ' + HOSTILE + ' ' + LONG,
    kernel: '6.8.0-123456789-generic-' + LONG, arch: 'x86_64',
    swapUsed: 98765432109, swapTotal: 123456789012, user: LONG,
    cores: Array.from({ length: 16 }, (_, i) => ({ name: 'CPU' + i + '-' + LONG, percent: 100 })),
    disks: [
      { mount: PATH, filesystem: '/dev/mapper/' + LONG, used: 987654321098,
        avail: 123456789012, total: 1111111111110, percent: 100 },
      { mount: '/', filesystem: '/dev/sda2', used: 50000000000,
        avail: 60000000000, total: 110000000000, percent: 45 },
    ],
    nets: [
      { iface: LONG, rxRate: 12345678901, txRate: 9876543210,
        rxErrors: 123456789, txErrors: 987654321, rxDropped: 123456, txDropped: 654321,
        rxBytes: 123456789012345, txBytes: 98765432109876 },
      { iface: 'wlan0', rxRate: null, txRate: null, rxErrors: 0, txErrors: 0,
        rxDropped: 0, txDropped: 0, rxBytes: 123456789, txBytes: 98765432 },
    ],
    gpu: [{ name: 'card0-' + LONG, busyPercent: 87.5, vramUsed: 12345678901,
      vramTotal: 17179869184, available: true },
      { name: 'card1', busyPercent: null, vramUsed: null, vramTotal: null, available: false }],
    blockDevices: [{ name: 'nvme0n1', model: LONG + ' SSD', sizeBytes: 512110190592,
      rotational: false, smartAvailable: false }],
    alertLog: [
      { label: 'CPU usage ' + LONG, message: 'CPU reached 100% on ' + LONG + ' ' + HOSTILE,
        at: Date.now() },
    ],
    newAlerts: [],
  }),
  processes: async () => ({ rows: procs, engine: 'rust-' + LONG }),
  settingsGet: async () => settings,
  settingsSet: async s => { settings = s; return settings; },
  kill: async () => ({ ok: true }),
  exportHistory: async () => ({ ok: true, filePath: PATH }),
  historyRange: async range => ({ ok: true, range, tier: 'hourly',
    points: Array.from({ length: 48 }, (_, i) => ({ at: Date.now() - (47 - i) * 3600e3,
      n: 1800, cpu: 40 + (i % 50), mem: 60, rx: 1234567, tx: 765432,
      cpuMax: 99, memMax: 88 })),
    buckets: 48, samples: 86400, avgCpu: 55.5, avgMem: 60, peakCpu: 99,
    peakMem: 88, from: Date.now() - 47 * 3600e3, to: Date.now(), notice: '' }),
  topConsumers: async () => ({ ok: true, samples: 1800, minutes: 60,
    consumers: [{ comm: LONG, avgCpu: 42.5, peakRss: 12345678901, minutesSeen: 60 },
      { comm: 'mock-app', avgCpu: 3.2, peakRss: 12345678, minutesSeen: 12 }] }),
  historyClear: async () => ({ ok: true, cleared: true }),
  openGithub: async () => {},
});
