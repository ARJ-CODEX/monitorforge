# MonitorForge 1.0.5

Persistent history and process insight update (2026-12-27). Native Linux desktop application: AppImage and .deb (x64), unsigned; verify downloads against SHA256SUMS.

- Long-term history survives restart: minute detail for 24 hours, hourly averages for 14 days, daily averages for a year, with peaks kept and a Live/hour/24-hour/7-day/30-day/90-day/year range picker. Export saves the viewed range as CSV or JSON.
- Per-process CPU/memory sparklines for the last hour and a top-consumers ranking by average CPU with peak memory.
- Graphics busy percent and video memory when the device exposes them, honest unavailable state otherwise; SMART health is unavailable because MonitorForge never requests administrator rights.
- No account, no telemetry, no network traffic; history is a small bounded file on this device only.
- The redundant author label has been removed from the interface. The three circular A.R.J link icons (GitHub, the A.R.J apps home, and the coffee donate icon) remain in the menu footer above © A.R.J.
- Existing settings are preserved; history starts collecting from first run.
- You can support A.R.J voluntarily through the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. No feature is locked behind a donation.

## Downloads

- `MonitorForge-1.0.5-linux-x86_64.AppImage` — portable AppImage (x86_64)
- `MonitorForge-1.0.5-linux-amd64.deb` — Debian/Ubuntu package (amd64)
- `RELEASE_NOTES.md`
- `SHA256SUMS` — verify downloads with `sha256sum -c SHA256SUMS`

## License

Proprietary A.R.J License.
