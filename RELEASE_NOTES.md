# MonitorForge 1.0.0 — Release Notes

Owner: A.R.J · Brand: FORGE · Platform: Ubuntu/Linux (x64), native installable packages only.

## Downloads
- `MonitorForge-1.0.0-linux-x86_64.AppImage` — `chmod +x` and run.
- `MonitorForge-1.0.0-linux-amd64.deb` — `sudo apt install ./MonitorForge-1.0.0-linux-amd64.deb`.
- Verify with `sha256sum -c SHA256SUMS.txt`.

## Included
- Live CPU (total + per-core), memory, swap, disk, network rates/totals, load, uptime, temperature/battery when exposed by hardware.
- History charts (300 samples) with CSV/JSON export; pause and 1–10 s refresh intervals.
- Searchable, sortable process list with detail view; SIGTERM/SIGKILL only after explicit confirmation; no administrator rights requested.
- Threshold alerts (CPU, memory, disk, temperature, swap) with five-minute cooldown and optional desktop notifications.
- Rust process scanner (measured 1.87x faster than the JavaScript path) with automatic JavaScript fallback.
- Hamburger navigation, keyboard access, visible focus, reduced-motion support, full in-app guide and `GUIDE.md`.
- No network traffic or telemetry; settings stored locally; single instance; no orphaned timers or helper processes on close.

## Honest limitations
- Packages are unsigned; verify the SHA-256 checksums.
- Temperature/battery depend on hardware exposing `/sys` sensors (often absent in virtual machines).
- Process CPU is sampled between refreshes; very short-lived processes may be missed.
- Other users' processes cannot be ended without administrator rights, which MonitorForge never requests.
- Pro/sponsor is architecture placeholder only: no checkout, no wallet address.

## License
Proprietary A.R.J License (see `LICENSE`). Not MIT.
