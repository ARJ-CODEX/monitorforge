# Rust Assessment — MonitorForge

Owner: A.R.J. Rule: Rust only where a measured benefit exists, with a safe fallback.

## Hot path assessed
Process scanning: reading `stat`, `status`, and `cmdline` for every process on each refresh (default every 2 seconds). All other work (CPU/memory/network parsing, charts, alerts) is a few small files and measured well below frame budget in JavaScript, so it stays in JavaScript.

## Measurement
`node tests/bench.mjs` — 30 full scans each, same machine, same process set (~40 processes; build machine under shared load, so absolute times are pessimistic):

| Implementation | ms per scan |
|---|---|
| JavaScript (async /proc reads + parse) | 54.23 |
| Rust helper (`monitorforge-proc`, incl. process spawn + JSON parse) | 29.05 |

Speedup: **1.87x** (an earlier run under heavier parallel load measured 1.35x: 66.9 ms vs 49.5 ms). The Rust helper also keeps hundreds of file reads and parsing allocations out of the Electron main process, reducing GC pressure during sampling.

## Decision
Ship the Rust scanner as an extra resource. If it is missing, fails, or returns no rows, the main process automatically falls back to the equivalent JavaScript scanner (same fields, same validation). The UI shows which engine is active. The helper only reads `/proc`; it never signals processes.

## Simulation overhead
Under the real-load simulation (`tests/simulate.mjs`: CPU spinners, ~190 MB memory hog, 60 extra processes, disk writes), a full sample (system snapshot + Rust process scan) averaged 197 ms and peaked at 592 ms while the machine was saturated by the load itself plus parallel builds. At the default 2-second interval this is a small fraction of the interval, and sampling is single-flight (a slow sample never stacks up timers).
