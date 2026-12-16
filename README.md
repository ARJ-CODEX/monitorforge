# MonitorForge

MonitorForge is a native Ubuntu/Linux system monitor by A.R.J, published under the FORGE brand.

It shows live CPU (total and per-core), memory, swap, disk, network rates, load, uptime, temperature and battery when the hardware reports them, history charts, threshold alerts with desktop notifications, and a searchable, sortable process list with safe, confirmation-gated process ending.

## Install

Downloadable native packages only (no web/PWA release):

- **AppImage:** make executable (`chmod +x MonitorForge-*.AppImage`) and run it.
- **Debian package:** `sudo apt install ./MonitorForge-*.deb`

Verify downloads against `SHA256SUMS.txt` in the release folder: `sha256sum -c SHA256SUMS.txt`.

## Features

- Overview cards, health score, per-core CPU bars, top processes
- CPU/memory and network history charts (300 samples), CSV/JSON export
- Processes: search, sort, my-processes filter, detail panel, SIGTERM/SIGKILL only after explicit confirmation
- Disks and network interfaces with totals, errors, and dropped packets
- Alerts: CPU, memory, root disk, temperature, swap thresholds; five-minute cooldown; optional notifications
- Hamburger navigation, keyboard access, visible focus, reduced-motion support, readable type
- Rust process scanner with a measured benefit and a JavaScript fallback (see `docs/RUST_ASSESSMENT.md`)
- No network traffic, no telemetry, settings stored locally only
- No orphaned timers or helper processes on close; single-instance behavior

## Documentation

See `GUIDE.md` for the full user guide (also available inside the app), `docs/LESSONS.md` for engineering lessons, and `RELEASE_NOTES.md` for release details.

## Pro and sponsorship

A Pro tier and sponsorship path are planned architecture only in this release. There is no checkout and no wallet address. Do not send payment to any address claiming to represent MonitorForge unless A.R.J publishes it in the official repository.

## Contributors

Verified bug reporters may opt in to be credited by name and GitHub profile as development contributors (see `CONTRIBUTORS.md`). A.R.J remains the owner. No credit is added without verification and explicit consent.

## License

Proprietary A.R.J License. See `LICENSE`. Copyright (c) A.R.J. All rights reserved.
