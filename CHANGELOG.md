# Changelog

## 1.0.4 — 2026-12-26

- A.R.J link icons in the app menu: GitHub, the A.R.J apps home and the coffee donate icon, with © A.R.J below them.
- No Pro checkout is configured in this release and no payment is taken in the app. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. The free version is complete.

## 1.0.3 — 2026-12-25

- Deep bug-hunt hardening: cleared/invalid alert thresholds fall back to safe defaults; disk and memory readings are sanitized (no NaN, negative, or over-100 values reach the UI); history CSV export skips invalid timestamps and never emits NaN.
- Safer process ending: identity is re-checked at signal time (PID-reuse guard) and the app's own renderer can never be ended.
- Helper processes: output caps are hard caps with truncation reported; exit cleanup kills whole process groups, including grandchildren holding pipes, so nothing is orphaned.
- Settings saves are serialized, assigned in memory only after the atomic rename succeeds, and save/export failures are reported honestly instead of false success.
- Stronger renderer hardening: trusted-sender IPC guard, permission handler, webview attach blocked, stricter CSP.
- Unsigned Linux x86_64 AppImage and .deb; verify the SHA-256 checksums.

## 1.0.2 — 2026-12-18

- Scrollability fix (2026-12-18 scroll audit): confirmation dialogs now cap their height and scroll internally, so the dialog text and its buttons stay reachable in short windows.
- Unsigned Linux x86_64 AppImage and .deb; verify the SHA-256 checksums.

## 1.0.1

- Back law: closing the MonitorForge window now asks Stay / Exit first, with
  stronger wording when unsaved changes or a running operation would be
  lost. Internal Back/navigation stays immediate unless unsaved data or a
  running operation is at stake, then it asks with clear options.
- Confirmed exit runs cleanup and waits for helper processes to end, so
  no zombie or orphaned processes remain. Saved data/config preserved.
- Unsigned Linux x86_64 AppImage and .deb; verify the SHA-256 checksums.

- Permanent-test audit: sampling now coalesces in the main process, process/display caps report truncation, and periodic refresh preserves keyboard focus.

## 1.0.0

- First native Ubuntu/Linux release: AppImage and Debian package.
- Live CPU (per-core), memory, swap, disk, network, load, uptime, temperature, battery.
- History charts with CSV/JSON export.
- Searchable, sortable processes with confirmation-gated SIGTERM/SIGKILL.
- Threshold alerts with cooldown and optional desktop notifications.
- Rust process scanner with JavaScript fallback; measured in `docs/RUST_ASSESSMENT.md`.
- Full in-app guide and `GUIDE.md`; Pro/sponsor architecture placeholder only.
