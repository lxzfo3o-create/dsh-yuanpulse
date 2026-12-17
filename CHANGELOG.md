# Changelog

All notable changes to YuanPulse (元息) are documented here. Versions follow
[Semantic Versioning](https://semver.org/).

## [1.1.0] — 2026-12-17

### Added

- **Live rate synchronization** — the host anonymously revalidates DeepSeek's
  official Chinese pricing Markdown on start, every 15 minutes, and on demand.
  `ETag` / `Last-Modified` conditional requests, strict validation before
  installation, bounded snapshots, and arrival-time pricing keep old receipts
  on the price that applied when they arrived.
- **Session overview** — an in-ledger “All sessions” tab with a quiet cost
  table, a zero-token local roll-up served by `GET /yuanpulse/sessions`, and
  sort pills for **Costliest first** and **Most recent**. Sidebar rows show a
  subdued per-session cost through the official trailing slot.
- **Per-session cost trends** — compact SVG sparklines in the overview table
  and the current-session ledger. They use only priced receipts and take the
  upper bound of uncertain ranges; panels without priced calls stay empty.
- **Readable type scale** — a font-size range control in the ledger, persisted
  locally and bounded from 11 to 16 px. It changes no accounting or layout
  semantics.
- **Release packaging** — MIT license, bilingual documentation, this changelog,
  a GitHub Actions test matrix, and reproducible npm tarball + ZIP artifacts
  with SHA-256 checksums.

### Reliability

- Every amount stays an integer nano-CNY value end to end. The four-decimal
  display format is applied only when rendering.
- The overview exposes only accounting numbers, title/time metadata, and a
  bounded per-turn sparkline series. It never reads prompts, credentials,
  tool arguments, or recent per-call payloads.
- The package audit now covers both local read-only routes, both locales,
  timers and network boundaries, and release documents.

### Compatibility

- Existing projection id `yuanPulse`, storage paths, dock/stamp behavior,
  quiet styling, and API rate routes are preserved.
- Requires DeepSeek Harness with `sessionProjections`, `sessionQuery`, and
  `webServer` host services plus the `slots` client service.

## [1.0.0] — 2026-12-15

### Added

- Zero-token CNY ledger for DeepSeek Harness with integer-exact nano-CNY
  accounting, strict receipt validation, gap/unpriced classification, and
  turn-by-turn receipts.
- Official DeepSeek list-price baseline, peak/off-peak and holiday handling,
  four-decimal display, cached-savings estimates, and a complete local rate
  table.
- Polished low-key dark/light theme, keyboard-accessible ledger disclosure,
  Chinese-first bilingual copy, and the transparent ledger entry and per-turn
  stamp.

[1.1.0]: https://github.com/lxzfo3o-create/dsh-yuanpulse/releases/tag/v1.1.0
[1.0.0]: https://github.com/lxzfo3o-create/dsh-yuanpulse/releases/tag/v1.0.0
