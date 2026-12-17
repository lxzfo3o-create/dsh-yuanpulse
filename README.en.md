# YuanPulse · 元息

**A zero-token, integer-exact CNY ledger for every DeepSeek Harness conversation.**

YuanPulse is a local-first DeepSeek Harness (DSH) plugin. A quiet ledger entry
sits in the composer bar, a matching one-line receipt closes each turn, and
opening the entry reveals a complete ledger: priced cost, cached-input /
uncached-input / output breakdown, peak and off-peak rates, cache savings, and
every missing or unpriced receipt.

> It never calls a model, adds a prompt section, registers a tool, or inserts
> context into a conversation. Its only outbound request is an anonymous,
> read-only GET for DeepSeek's official Chinese pricing Markdown. No session,
> usage, or credential is sent. **YuanPulse itself consumes zero tokens.**

## What you see

| Where | What it shows |
| --- | --- |
| Below the composer | A subdued inline ledger entry with the session subtotal, latest turn cost, and rate state. It stays transparent and borderless until hovered or expanded. |
| End of each turn | A quiet text stamp with that turn's cost, call count, tokens, cache savings, and any integrity notice. |
| Ledger page | A reading-first overlay with quiet type, thin rules, four-decimal CNY amounts, a neutral cost-composition bar, effective rate card, integrity statement, expandable turns and calls, methodology, and the full official price table. |
| Sidebar session rows | A small, low-contrast per-session priced cost from the local roll-up. The native timestamp remains intact. |
| Cost overview tab | Every local session ranked by cost. Use **Costliest first** or **Most recent**; each row includes a compact per-turn sparkline and priced cost. |
| Font size | A **font size** slider in the ledger header adjusts the ledger type scale from 11 to 16 px and remembers the preference locally. |

The UI is Chinese-first with a complete English locale, and follows DSH's
dark/light theme and reduced-motion preference.

## Accuracy and honest boundaries

YuanPulse never invents a number to make a total look complete.

1. **Integer money only.** Amounts accumulate in integer nano-CNY (`BigInt`,
   1 CNY = 10⁹ nano-CNY). Public prices in CNY per million tokens multiply by
   1000 to become integer nano-CNY per token. Totals are accumulated at full
   precision; rounding happens only when displaying exactly four decimal
   places. Display rounding never flows back into a total.
2. **All token buckets must be present.** Uncached input, cached input, output,
   and optional cache-write tokens come from the provider receipt. A missing,
   malformed, or inconsistent bucket makes the whole call *unpriced* instead
   of silently contributing zero.
3. **Streaming, retries, and compaction are accounted for separately.** A
   settled streaming receipt replaces its draft for the same turn and step.
   A retry after `llm/retry-started` is a new billable call. Compaction
   summaries are priced on their own and never erase conversation usage.
4. **Missing usage is not zero.** Failed calls, missing receipts, interrupted
   routes, title generation, web search, and unknown event types are counted
   as gaps. Gaps and unpriced calls are excluded from the known amount and
   remain visible.
5. **Uncertain time bands are ranges.** Peak is 09:00–12:00 and 14:00–18:00
   Beijing time on working days, excluding official holidays. Bridge working
   days or dates outside the bundled official calendar show an honest
   `[off-peak, peak]` range when a peak rate could apply. It is never shown as
   a certain single value.
6. **Unknown routes and models stay unpriced.** Only verified DeepSeek official
   routes and models in the installed/current price book are priced. Third-
   party routes, unknown models, separately billed cache writes, and history
   before the baseline's effective date stay unpriced.
7. **Nothing is rounded or dropped from totals.** Display may collapse a long
   list, but every loaded call, gap, and unpriced token count remains in the
   totals. The ledger labels how many calls are not individually displayed.

### What the amount is not

- It is a reference calculated from **public API list prices and provider
  usage receipts**, not the final DeepSeek invoice. Free credit, grants,
  coupons, enterprise discounts, tax, separately priced Search/Fetch/OCR/audio
  APIs, and auxiliary requests are outside this ledger.
- Amounts are CNY as published in the official CNY price table. No exchange
  rate, balance, plan, or recharge state is guessed.
- It updates when DSH receipts/projections change; it does not estimate usage
  mid-stream before a receipt settles.

## Live official pricing without model tokens

The host process owns the only pricing network path:

- On start, every **15 minutes**, when the ledger requests a normal refresh,
  and on **Check now**, it sends an anonymous read-only GET to
  `https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md`.
- Requests carry `ETag` / `Last-Modified` conditionals and accept `304 Not
  Modified`; as a cross-origin request it uses no credentials, cookies,
  referrer, or redirect following, with a 15-second timeout and 512 KiB body
  cap.
- A document is parsed strictly: six price buckets, model table, currency,
  peak/off-peak sections, date, and complete rows must validate. Only a
  verified *changed* price fingerprint is appended at server-validation time.
  Cache writes are atomic and retain at most 128 changed snapshots.
- Network failures, rate limits, or layout changes keep using the last
  verified prices and surface the sync error plus last success time in the
  rate card. They never write an unverified price.
- New prices apply to new receipts. Existing receipts replay with the snapshot
  that was effective when they arrived, as long as it remains in the bounded
  timeline. The bundled baseline is never overwritten on disk.
- The local status routes are same-origin, read-only JSON (`GET`/`HEAD`):
  `/yuanpulse/rates` for sync state and `/yuanpulse/sessions` for the compact
  local overview. Neither is an API proxy or a model route.

## Zero-token architecture

- **Host:** one pure `yuanPulse` session projection, an optional rate sync
  service, and a read-only local session overview. There are no tools,
  prompts, agents, system-prompt sections, or model calls. Network access is
  confined to the official pricing page in the rate-sync module.
- **Client:** three official display slots only —
  `conversation.composer.dock`, `conversation.chat.turnTail`, and
  `sidebar.session.row.trailing`. It reads the existing projection and the two
  same-origin local routes. It never calls a pricing or model API directly.
- **Overview privacy:** the local roll-up exposes only session id/title/time,
  aggregate accounting counts and integer amounts, and at most 16 per-turn cost
  points for a sparkline. It does not read prompts, assistant text, tool
  arguments, credentials, or recent per-call payloads. Sparklines use priced
  receipts only; range turns use their upper bound and unpriced calls stay
  unpriced.
- **Zero added model tokens:** opening the ledger, switching to the overview,
  sorting, hovering a sparkline, running the background price check, or
  changing the font size adds no system/user/assistant message and makes no
  model request. DSH's own platform telemetry is unchanged.

## Pricing baseline

CNY per million tokens. The bundled baseline was checked on **2026-12-15**;
the official page is revalidated automatically as described above.

| Model | Time | Cached input | Uncached input | Output |
| --- | --- | ---: | ---: | ---: |
| DeepSeek Flash | Off-peak | ¥0.0200 | ¥1.0000 | ¥4.0000 |
| DeepSeek Flash | Peak | ¥0.0400 | ¥2.0000 | ¥8.0000 |
| DeepSeek V4 Pro | Off-peak | ¥0.1500 | ¥4.5000 | ¥13.5000 |
| DeepSeek V4 Pro | Peak | ¥0.3000 | ¥9.0000 | ¥27.0000 |

`deepseek-flash` includes the legacy aliases `deepseek-v4-flash` and
`deepseek-v4-flash-vision-exp`. See the official
[DeepSeek API pricing page](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)
for the original source and the bundled price table inside the ledger for the
full live catalog.

## Install and use

This is a local DSH bundle with `cordis.patch.yml`, a host entry, and a web
client entry. Enable it through DSH's plugin manager. No manual edits to the
profile's `package.json` or `cordis.patch.yml` are required.

Open the ledger from the quiet entry below the composer. Use the ledger's
**Session / Overview** tabs to switch between this conversation and the local
cost overview. The overview's sort control offers **Costliest first** and
**Most recent**; sidebars show a small cost beside the native timestamp.
Use the font-size slider in the ledger header to adjust reading size, press
`Esc` or click outside to dismiss, and use Tab/Enter/Space for keyboard access.

## Storage and privacy

- Accounting data stays inside DSH's existing session events and in-memory
  projection. YuanPulse sends no usage or conversation content anywhere.
- The sync cache stores only the verified public price catalog, validator
  metadata, and request headers at
  `~/.dsh/storages/yuanpulse/rates.json` (or under `$DSH_HOME`). It is atomic,
  capped at 512 KiB, and never stores credentials, prompts, or usage.
- The only local browser preferences are non-sensitive presentation settings
such as the font size, kept in localStorage. No cookie,
  analytics, remote font, remote image, or external asset is requested by the
  client.
- The overview is computed on demand from already-existing DSH session
  projections. It is read-only and does not modify session history.

## Development and verification

```bash
cd yuanpulse
node --test --test-isolation=none test/*.test.mjs   # 49 tests
node scripts/audit-package.mjs                      # static package audit
```

The suite covers exact integer price matching, peak boundaries, holidays and
bridge days, unpriced conditions, strict usage validation, streaming/retry/
compaction accounting, random event-stream properties, checkpoint parsing,
four-decimal half-up rendering, real client loader structure, live price sync
with injected fetch (conditional requests, 304, timeline changes, atomic cache,
failure retention, forced checks, timer cleanup), cross-session overview
ordering and roll-up privacy, and bounded overview concurrency/caching.

Release notes are in [CHANGELOG.md](CHANGELOG.md). The package is licensed
under the [MIT License](LICENSE).
