# MonitorForge Guide

MonitorForge by A.R.J (FORGE brand) is a native Ubuntu/Linux system monitor.

## Install and start

- AppImage: `chmod +x MonitorForge-1.0.4-linux-x86_64.AppImage`, then run it.
- Debian package: `sudo apt install ./MonitorForge-1.0.4-linux-amd64.deb`, then launch MonitorForge from the applications menu.
- Verify checksums with `sha256sum -c SHA256SUMS.txt` before installing.

## Overview

Live CPU, memory, root disk, network, health score, and uptime cards; per-core CPU bars; top processes; and history charts for CPU/memory and network. Use the interval selector (1–10 seconds) and Pause/Resume in the top bar. Export history as CSV or JSON, or clear it. History keeps the most recent 300 samples in memory only.

## Processes

Search by name, command, or PID; filter to your own processes; click a column heading to sort. Select a row for detail (state, parent, threads, CPU, memory, owner, command line).

Ending a process: choose **End process (SIGTERM)** to ask it to exit, or **Force end (SIGKILL)** to force it. Both open a confirmation dialog naming the process and signal; you must tick the confirmation box and press the confirm button. Nothing is sent before that. SIGKILL can lose unsaved data in that program. Processes owned by other users cannot be ended without administrator rights, which MonitorForge never requests; the refusal is shown plainly.

Process CPU is measured between samples, so it reads 0% on the first sample after launch.

## Disks and network

Mounted filesystems with used/available space, and each network interface (loopback excluded from headline rates) with current rates, totals since boot, errors, and dropped packets. Counter resets are reported as 0 rather than a false spike.

## Alerts

Set thresholds for CPU, memory, root disk, temperature, and swap, and enable each type individually. When a value reaches its threshold, an alert is recorded in the history and, if notifications are enabled, a desktop notification is shown. Each type repeats at most once every five minutes.

## Settings and accessibility

Refresh interval, reduced motion, and notifications are saved on this device only. Navigation is via the hamburger menu; all controls are keyboard reachable with visible focus; type is sized for readability; the system reduced-motion preference is respected.

## Data safety

MonitorForge reads standard Linux system files (`/proc`, `/sys`) and `df` output. It sends no data over the network, stores only your settings locally, and never ends a process without explicit confirmation. On close, sampling timers stop and helper processes are terminated; no zombie or orphaned processes remain.

## Pro and sponsorship

A Pro tier is planned architecture only in this release: no Pro checkout is configured yet, and no paid feature is required. To support A.R.J, tap the coffee icon — it opens the official donate page.

## Troubleshooting

- Temperature or battery shows "no temp sensor" / "no battery": the hardware or virtual machine does not expose it.
- Process CPU is 0%: wait for the second sample.
- A process cannot be ended: check its owner in the detail panel.
- Charts say "collecting samples": at least two samples are needed.

## Contributors

Verified bug reporters may opt in to be credited by name and GitHub profile as development contributors. A.R.J remains the owner. No credit is added without verification and explicit consent.

## License

Proprietary A.R.J License. See `LICENSE`.

## Closing the app and unsaved changes

Closing the MonitorForge window always asks Stay or Exit first, so the app never closes by accident from its main screen. The question is stronger when there are unsaved changes or work is running, and choosing Stay leaves everything untouched. Moving between views is immediate and keeps threshold edits on screen; unsaved thresholds or settings are called out in the exit question. After you confirm Exit, MonitorForge stops its own helper processes and waits for cleanup, so no zombie or orphaned processes are left behind. Your saved data and settings are preserved.
