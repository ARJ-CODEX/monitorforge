# MonitorForge 1.0.3

Deep-hardening release by A.R.J (2026-12-25). Native Linux desktop
application: AppImage and .deb (x64), unsigned; verify downloads
against SHA256SUMS.

- Cleared or invalid alert thresholds fall back to safe defaults instead
  of silently becoming extreme values.
- Disk and memory readings are sanitized before display; history CSV
  export skips invalid samples and never emits NaN.
- Process ending re-checks process identity at signal time (PID-reuse
  guard) and refuses to end the app's own renderer.
- Helper output caps are hard caps with truncation reported; exit
  cleanup kills whole process groups so no grandchild helper remains.
- Settings saves are serialized with rollback on failure, and save or
  export failures are reported honestly.
- Stronger renderer hardening: trusted-sender IPC guard, permission
  handler, webview attach blocked, stricter CSP.

Downloads:
- `MonitorForge-1.0.3-linux-x86_64.AppImage` — `chmod +x` and run.
- `MonitorForge-1.0.3-linux-amd64.deb` — `sudo apt install ./MonitorForge-1.0.3-linux-amd64.deb`.
- Verify with `sha256sum -c SHA256SUMS` before installing.

---

# MonitorForge 1.0.2

Scrollability-fix release by A.R.J (2026-12-18). Native Linux desktop
application: AppImage and .deb (x64), unsigned; verify downloads
against SHA256SUMS.

- Confirmation dialogs now cap their height and scroll internally, so the dialog text and its buttons stay reachable in short windows.
- Found by the 2026-12-18 scrollability audit of all released apps and
  re-tested after the fix.

## Honest limitations

- Builds are not code-signed (unsigned); the SHA-256 checksums are the
  integrity check.
- Not yet tested on a real Ubuntu desktop; verification was automated
  tests plus packaged-build checks in the build environment.

---

# MonitorForge 1.0.1

Back-law release by A.R.J. Native Linux desktop application: AppImage and
.deb (x64), unsigned; verify downloads against SHA256SUMS.

- Closing the window now asks Stay / Exit first, with stronger wording when
  unsaved changes or a running operation would be lost.
- Internal Back/navigation is immediate unless unsaved data or a running
  operation is at stake, then it asks with clear Keep/Discard options.
- A confirmed exit runs cleanup and waits for helper processes to end, so
  no zombie or orphaned processes remain. Saved data and settings are
  preserved.

- Similar-bugs audit fixes: CPU/memory/disk/core bars now render at their real width under the strict CSP (CSSOM custom property, no inline styles), helper processes are killed as a whole process group so no grandchild can hang sampling or outlive the app, a refresh requested while busy is queued instead of dropped, and settings saves use unique exclusive temp files.

- Permanent-test audit: sampling now coalesces in the main process, process/display caps report truncation, and periodic refresh preserves keyboard focus.

---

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
