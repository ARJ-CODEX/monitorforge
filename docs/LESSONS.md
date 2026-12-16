# MonitorForge Lessons

Recorded mistakes, solutions, and reusable decisions. Owner: A.R.J.

## Process names are hostile input
- Mistake risk: splitting `/proc/<pid>/stat` on whitespace breaks when `comm` contains spaces or parentheses, shifting every later field (CPU ticks, threads, RSS).
- Solution: parse between the first `(` and the last `)`; unit-test with `weird ) name (x`. Same logic in the Rust scanner.

## First sample must not lie
- Mistake risk: CPU and process percentages need a delta; showing 0% on first paint looks broken, inventing a value is worse.
- Solution: take a brief 200 ms delta sample for headline CPU on first snapshot; process CPU honestly reads 0% until the second sample, documented in the guide.

## Counter resets create false spikes
- Mistake risk: network counters reset on interface restart; naive subtraction yields huge or negative rates and false alerts.
- Solution: if a counter decreases, report 0 for that interval. Unit-tested.

## Killing processes needs a hard gate
- Mistake risk: a single click ending a process, or a renderer bug signalling the wrong PID.
- Solution: confirmation dialog naming process, PID, and signal, plus a required checkbox; the main process independently validates PID range, rejects PID 1 and itself, allowlists SIGTERM/SIGKILL, and requires `confirmed: true`. No administrator rights are ever requested.

## Icon frame cropped by circle mask
- Mistake: first icon contact sheet showed the gold frame clipped under a circle launcher mask.
- Solution: shrank artwork into an 82% safe zone with transparent margin; re-rendered circle/squircle/rounded masks and 96/64/48/32 px sizes and visually verified the complete frame is visible.

## Rust only where measured
- Decision: process scanning is the hot path (hundreds of `/proc` reads per refresh). Measured Rust vs JavaScript in `docs/RUST_ASSESSMENT.md`; kept Rust with a full JavaScript fallback so a missing or failing helper never breaks the app.

## No zombies, no orphan timers
- Decision: one sampling timer in the renderer (cleared on pause, interval change, unload), every spawned child tracked in the main process and killed on quit, single-instance lock. Verified by smoke test process checks after quit.

## Settings are untrusted on load
- Decision: settings file and IPC payloads are validated and clamped in `core.validateSettings` (interval allowlist, threshold ranges, boolean coercion), so a corrupted or hostile settings file cannot break sampling or alerts.

## Health bar color semantics (found in GUI simulation)
- Mistake: the health-score bar used the same "hot at >=90" rule as usage bars, so a healthy score of 90 rendered red, implying danger.
- Solution: inverted threshold for the health card (red only below 50); verified in the GUI harness screenshot. Lesson: bar color must follow the meaning of the metric, not a shared threshold.

## Debian packaging on a small /tmp
- Mistake: electron-builder's fpm staging failed (`tar failed`) because /tmp is a 512 MB tmpfs and the unpacked app is ~275 MB; a retry also timed out during xz compression under shared CPU.
- Solution: built the .deb directly with `dpkg-deb` (gzip) from the electron-builder `linux-unpacked` output, with an explicit control file, desktop entry, icon, and /usr/bin symlink. Verified with `dpkg-deb -I`. Also fixed control-directory permissions (2770 rejected; must be 0755).

## Killing the test harness instead of the app
- Mistake: `pkill -f linux-unpacked/monitorforge` matched the test script's own command line and killed the harness; killing the xvfb-run wrapper also left the app running, which first looked like an orphan-process bug in the app.
- Solution: launch the app directly against a manually started Xvfb, SIGTERM the main PID, and count processes by exact name (`pgrep -x`). Result: two launch/close cycles, 0 processes left, 0 zombies. Lesson: verify cleanup with exact process identity, not pattern matching that can match the tester.

## SIGTERM-handler race in simulation
- Mistake: the stubborn-process simulation sent SIGTERM 300 ms after spawn; under heavy load the handler was not installed yet, so the process died and the next kill threw ESRCH.
- Solution: wait 2 s for handler installation and guard kills. Simulation then passed end to end. Same class of race exists in real usage: a just-started process may not have its handlers ready, which is why MonitorForge defaults to SIGTERM with confirmation and offers SIGKILL explicitly.
