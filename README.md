# MonitorForge

MonitorForge is a native Ubuntu/Linux system monitor published under the FORGE brand. © A.R.J

It shows live CPU (total and per-core), memory, swap, disk, network rates, load, uptime, temperature and battery when the hardware reports them, persistent history charts, threshold alerts with desktop notifications, and a searchable, sortable process list with safe, confirmation-gated process ending. Everything is free in this release: no account, no telemetry, no network traffic, and the monitor itself is bounded and light on low-end hardware.

## Install

Downloadable native packages only (no web/PWA release):

- **AppImage:** make executable (`chmod +x MonitorForge-*.AppImage`) and run it.
- **Debian package:** `sudo apt install ./MonitorForge-*.deb`

Verify downloads against `SHA256SUMS.txt` in the release folder: `sha256sum -c SHA256SUMS.txt`.

## Features

- Overview cards, health score, per-core CPU bars, top processes
- Persistent history that survives restart: minute detail for 24 hours, hourly averages for 14 days, daily averages for a year, peaks always kept; range picker (Live, hour, 24 hours, 7/30/90 days, year) and CSV/JSON export of the viewed range
- Per-process CPU/memory sparklines for the last hour and a top-consumers ranking by average CPU with peak memory
- Graphics busy percent and video memory when the device exposes them, honest unavailable state otherwise; drive list with SMART health honestly unavailable (no administrator rights are ever requested)
- Processes: search, sort, my-processes filter, detail panel, SIGTERM/SIGKILL only after explicit confirmation
- Disks and network interfaces with totals, errors, and dropped packets
- Alerts: CPU, memory, root disk, temperature, swap thresholds; five-minute cooldown; optional notifications
- Hamburger navigation, keyboard access, visible focus, reduced-motion support, readable type
- Rust process scanner with a measured benefit and a JavaScript fallback (see `docs/RUST_ASSESSMENT.md`)
- No network traffic, no telemetry, no account; settings and bounded history stored locally only
- Process names and command lines in any language, including right-to-left text, are shown faithfully with bidi-safe layout; dates use your local time
- No orphaned timers or helper processes on close; single-instance behavior

## Documentation

See `GUIDE.md` for the full user guide (also available inside the app), `docs/LESSONS.md` for engineering lessons, and `RELEASE_NOTES.md` for release details.

## Pro and sponsorship

A Pro tier is planned architecture only in this release; no Pro checkout is configured yet. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. Do not send payment to any address claiming to represent MonitorForge unless it is on that official donate page.

## Contributors

Verified bug reporters may opt in to be credited by name and GitHub profile as development contributors (see `CONTRIBUTORS.md`). A.R.J remains the owner. No credit is added without verification and explicit consent.

## License

Proprietary A.R.J License. See `LICENSE`. Copyright (c) A.R.J. All rights reserved.

## Version 1.0.5 — persistent history and process insight

Long-term history now survives restart (minute detail for 24 hours, hourly
averages for 14 days, daily averages for a year, peaks kept) with a range
picker and export of the viewed range. Processes gain last-hour CPU/memory
sparklines and a top-consumers ranking. Graphics utilisation and video
memory are shown when the device exposes them and honestly unavailable
otherwise; SMART health stays unavailable because MonitorForge never
requests administrator rights. The redundant author label has been removed
from the interface; the three circular A.R.J link icons (GitHub, A.R.J apps
home, and the coffee donate icon) remain in the menu footer above © A.R.J.
Existing settings are preserved; history starts collecting from first run.

Download MonitorForge 1.0.5 (AppImage or .deb, Linux x86_64, unsigned) from the official releases page:
https://github.com/ARJ-CODEX/monitorforge/releases — verify your download against the published `SHA256SUMS` before installing.

## Version 1.0.4 — A.R.J links

The app menu carries the A.R.J link icons — GitHub, the A.R.J apps home and the coffee donate icon — with © A.R.J below them.

Download MonitorForge 1.0.4 (AppImage or .deb, Linux x86_64, unsigned) from the official releases page:
https://github.com/ARJ-CODEX/monitorforge/releases — verify your download against the published `SHA256SUMS` before installing.

## Version 1.0.3 — deep hardening

Deep bug-hunt hardening: cleared or invalid alert thresholds fall back to
safe defaults, disk/memory readings are sanitized before display, history
CSV export skips invalid samples instead of failing, process ending
re-checks process identity at signal time and refuses the app's own
renderer, helper output caps are hard caps with truncation reported,
settings saves are serialized with rollback on failure, save/export
failures are reported honestly, and exit cleanup kills whole process
groups so no grandchild helper is left behind.

## Version 1.0.2 — scrollability fix

Confirmation dialogs now cap their height and scroll internally, so the dialog text and its buttons stay reachable in short windows.

## Version 1.0.1 — closing and unsaved changes

Closing the MonitorForge window always asks **Stay** or **Exit** first, so the
app never closes by accident from its main screen. The question is
stronger when there are unsaved changes or work is running, and choosing
Stay leaves everything untouched. Internal Back/navigation is immediate
unless unsaved data or a running operation would be lost. Unsaved alert thresholds or settings are called out in the exit question.
After you confirm Exit, MonitorForge stops its own helper processes and waits
for cleanup, so no zombie or orphaned processes are left behind. Saved
data and settings are preserved.

Download MonitorForge 1.0.3 (AppImage or .deb, Linux x86_64, unsigned) from
the official releases page:
https://github.com/ARJ-CODEX/monitorforge/releases — verify your download
against the published `SHA256SUMS` before installing.
