# MonitorForge Research Notes

Generic standards and competitor-category research (no competitor names in app or marketing copy). Owner: A.R.J.

## Category expectations
System monitors in this category commonly provide: per-core CPU, memory/swap, disk usage, network throughput, sortable process tables, history graphs, and threshold notifications. MonitorForge covers all of these in the free release, with CSV/JSON history export included.

## Standards applied
- Linux `/proc` and `/sys` interfaces as the data source (no kernel modules, no elevated privileges).
- Freedesktop desktop entry categories/keywords; AppImage and Debian package formats for native installation.
- WCAG-oriented practice: visible focus, keyboard operation, aria labels/roles, reduced-motion support, readable type sizes, no information conveyed by color alone (values are always numeric).
- Electron security practice: context isolation, sandbox, no Node in renderer, strict CSP with `connect-src 'none'`, navigation/window-open denial, validated IPC.
- Process signalling safety: explicit confirmation, signal allowlist, no privilege escalation.

## Honest limitations
- Temperature/battery depend on hardware exposing `/sys` sensors; virtual machines often do not.
- Process CPU is sampled, not exact accounting; short-lived processes may be missed between samples.
- Other users' processes can be viewed (subject to system `hidepid` settings) but not ended.
- Packages are unsigned in this build; verify SHA-256 checksums.
