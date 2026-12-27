# MonitorForge Guide

MonitorForge (FORGE brand) is a native Ubuntu/Linux system monitor. © A.R.J

## Install and start

- AppImage: `chmod +x MonitorForge-1.0.5-linux-x86_64.AppImage`, then run it.
- Debian package: `sudo apt install ./MonitorForge-1.0.5-linux-amd64.deb`, then launch MonitorForge from the applications menu.
- Verify checksums with `sha256sum -c SHA256SUMS.txt` before installing.

## Overview

Live CPU, memory, root disk, network, health score, and uptime cards; per-core CPU bars; top processes; and history charts for CPU/memory and network. Use the interval selector (1–10 seconds) and Pause/Resume in the top bar. The history range picker shows Live, the last hour, 24 hours, 7 days,
30 days, 90 days or a year. Saved history survives restart: minute detail
for 24 hours, hourly averages for 14 days and daily averages for a year.
Averages are sample-weighted and peaks are kept, so a short spike is never
averaged away invisibly. History is stored only on this device in a small
bounded file (a few hundred kilobytes at most) and dates are shown in your
local time. Export saves the range you are viewing as CSV or JSON. Clear
asks for confirmation, then deletes live samples, saved history and
top-consumer records; settings are kept.

## Processes

Top consumers over the last hour ranks processes by average CPU across
every sample in that hour, with peak memory and how many minutes each was
seen; it is saved on this device and survives restart. Search by name,
command, or PID; filter to your own processes; click a column heading to
sort. Select a row for detail (state, parent, threads, CPU, memory, owner,
command line) with CPU and memory sparklines for the last hour. Process
names and command lines in any language, including right-to-left text, are
shown faithfully.

Ending a process: choose **End process (SIGTERM)** to ask it to exit, or **Force end (SIGKILL)** to force it. Both open a confirmation dialog naming the process and signal; you must tick the confirmation box and press the confirm button. Nothing is sent before that. SIGKILL can lose unsaved data in that program. Processes owned by other users cannot be ended without administrator rights, which MonitorForge never requests; the refusal is shown plainly.

Process CPU is measured between samples, so it reads 0% on the first sample after launch.

## Disks, graphics and network

Mounted filesystems with used/available space, and each network interface
(loopback excluded from headline rates) with current rates, totals since
boot, errors, and dropped packets. Counter resets are reported as 0 rather
than a false spike. Graphics busy percent and video memory appear when the
device exposes them; otherwise MonitorForge says unavailable instead of
estimating. Physical drives are listed with model and size, but SMART
health needs a privileged tool and MonitorForge never requests
administrator rights, so health is honestly shown as unavailable.

## Alerts

Set thresholds for CPU, memory, root disk, temperature, and swap, and enable each type individually. When a value reaches its threshold, an alert is recorded in the history and, if notifications are enabled, a desktop notification is shown. Each type repeats at most once every five minutes.

## Settings and accessibility

Refresh interval, reduced motion, and notifications are saved on this device only. Navigation is via the hamburger menu; all controls are keyboard reachable with visible focus; type is sized for readability; the system reduced-motion preference is respected.

## Data safety

MonitorForge reads standard Linux system files (`/proc`, `/sys`) and `df` output. It sends no data over the network, stores only your settings and bounded history locally, and never ends a process without explicit confirmation. On close, sampling timers stop and helper processes are terminated; no zombie or orphaned processes remain.

## Pro and sponsorship

A Pro tier is planned architecture only in this release: no Pro checkout is configured yet, and no paid feature is required. To support A.R.J, tap the coffee icon — it opens the official donate page.

## Troubleshooting

- Temperature or battery shows "no temp sensor" / "no battery": the hardware or virtual machine does not expose it.
- Process CPU is 0%: wait for the second sample.
- A process cannot be ended: check its owner in the detail panel.
- Charts say "collecting samples": at least two samples are needed.
- A long history range is empty: saved history fills in while MonitorForge runs; ranges only contain time the app was actually sampling.
- Graphics or SMART health is unavailable: the device does not expose it without privileges MonitorForge does not request.

## Contributors

Verified bug reporters may opt in to be credited by name and GitHub profile as development contributors. A.R.J remains the owner. No credit is added without verification and explicit consent.

## License

Proprietary A.R.J License. See `LICENSE`.

## Closing the app and unsaved changes

Closing the MonitorForge window always asks Stay or Exit first, so the app never closes by accident from its main screen. The question is stronger when there are unsaved changes or work is running, and choosing Stay leaves everything untouched. Moving between views is immediate and keeps threshold edits on screen; unsaved thresholds or settings are called out in the exit question. After you confirm Exit, MonitorForge stops its own helper processes and waits for cleanup, so no zombie or orphaned processes are left behind. Your saved data and settings are preserved.
