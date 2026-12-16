/**
 * YuanPulse price book and integer arithmetic.
 *
 * All money is held as BigInt nano-CNY (1 CNY = 1,000,000,000 nano-CNY).
 * A published rate in CNY per million tokens multiplied by 1,000 gives the
 * exact number of nano-CNY charged for one token. Nothing here rounds.
 *
 * Rates are the public DeepSeek API CNY list prices checked on 2026-12-15.
 * When the calendar cannot prove which band applies we return an honest
 * interval instead of inventing a point estimate.
 */

export const NANO = 1_000_000_000n

export const PRICE_VERSION = 'cny-2026-12-15'
export const PRICE_EFFECTIVE_FROM = Date.parse('2026-09-15T00:00:00+08:00')
export const PRICE_VERIFIED_ON = '2026-12-15'
export const PRICE_SOURCE_URL = 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/'

/** Providers whose usage bills against the DeepSeek public CNY list. */
export const OFFICIAL_PROVIDERS = Object.freeze([
  'deepseek-official',
  'deepseek',
  'deepseek-account',
])

/** model -> [cache-hit input, uncached input, output], nano-CNY per token. */
export const MODELS = Object.freeze({
  'deepseek-flash': Object.freeze({
    offpeak: Object.freeze({ cache: 20n, input: 1000n, output: 4000n }),
    peak: Object.freeze({ cache: 40n, input: 2000n, output: 8000n }),
  }),
  'deepseek-v4-flash': Object.freeze({
    offpeak: Object.freeze({ cache: 20n, input: 1000n, output: 4000n }),
    peak: Object.freeze({ cache: 40n, input: 2000n, output: 8000n }),
  }),
  'deepseek-v4-flash-vision-exp': Object.freeze({
    offpeak: Object.freeze({ cache: 20n, input: 1000n, output: 4000n }),
    peak: Object.freeze({ cache: 40n, input: 2000n, output: 8000n }),
  }),
  'deepseek-v4-pro': Object.freeze({
    offpeak: Object.freeze({ cache: 150n, input: 4500n, output: 13500n }),
    peak: Object.freeze({ cache: 300n, input: 9000n, output: 27000n }),
  }),
})

/**
 * Statutory public holidays whose off-peak status is certain. The 2026 list
 * covers the whole year; entries before the effective date remain unpriced
 * because the old rate card is not assumed to equal this one.
 * Sources: State Council annual holiday arrangements as reflected by the
 * companion pricing calendars checked on 2026-12-13.
 */
export const STATUTORY_HOLIDAYS = new Set([
  // 2026
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
  '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  // Oct 4 is a Sunday. Oct 5–7 are weekdays inside the break but outside the
  // statutory core, so they are deliberately left in BRIDGE_WEEKDAYS below.
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04',
  // 2027 statutory dates
  '2027-01-01',
  '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08',
  '2027-04-05',
  '2027-05-01', '2027-05-02',
  '2027-06-09',
  '2027-09-15',
  '2027-10-01', '2027-10-02', '2027-10-03',
])

/**
 * Weekdays inside an extended holiday break but outside the statutory core.
 * Whether the provider charges holiday or weekday rates on these days is not
 * established by the checked source. In a possible peak window they produce
 * an interval [off-peak, peak]; outside it both readings give off-peak.
 */
export const BRIDGE_WEEKDAYS = new Set([
  '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07',
  '2027-02-09', '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
  '2027-05-03', '2027-05-04', '2027-05-05',
  '2027-10-04', '2027-10-05', '2027-10-06', '2027-10-07',
])

/** Last calendar year for which the holiday map above is complete. */
export const KNOWN_CALENDAR_THROUGH = 2027

/** Beijing is UTC+08:00 all year; no daylight-saving transitions exist. */
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

const CN_MAPS = {
  'deepseek-flash': 'DeepSeek Flash',
  'deepseek-v4-flash': 'DeepSeek V4 Flash',
  'deepseek-v4-flash-vision-exp': 'DeepSeek V4 Flash Vision EXP',
  'deepseek-v4-pro': 'DeepSeek V4 Pro',
}

/** Plain-data price book safe to send through a projection view. */
export const PRICE_BOOK = Object.freeze({
  version: PRICE_VERSION,
  currency: 'CNY',
  unit: 'nano-CNY per token (1 CNY = 1e9)',
  verifiedOn: PRICE_VERIFIED_ON,
  effectiveFrom: PRICE_EFFECTIVE_FROM,
  source: PRICE_SOURCE_URL,
  providers: OFFICIAL_PROVIDERS,
  models: Object.fromEntries(Object.entries(MODELS).map(([model, rates]) => [
    model,
    {
      label: CN_MAPS[model] ?? model,
      offpeak: {
        cache: rates.offpeak.cache.toString(),
        input: rates.offpeak.input.toString(),
        output: rates.offpeak.output.toString(),
      },
      peak: {
        cache: rates.peak.cache.toString(),
        input: rates.peak.input.toString(),
        output: rates.peak.output.toString(),
      },
    },
  ])),
})

const RATE_FIELDS = ['cache', 'input', 'output']
const RATE_TIERS = ['offpeak', 'peak']
const MAX_RATE_NANO = 10n ** 18n
const textRate = /^(0|[1-9][0-9]{0,17})$/
const textModel = /^[a-z0-9][a-z0-9._-]{0,79}$/

function validNanoString(value) {
  return typeof value === 'string' && textRate.test(value) && BigInt(value) <= MAX_RATE_NANO
}

function freezeBook(book) {
  return Object.freeze({
    ...book,
    providers: Object.freeze([...book.providers]),
    models: Object.freeze(Object.fromEntries(Object.entries(book.models).map(([id, model]) => [
      id,
      Object.freeze({
        label: model.label,
        offpeak: Object.freeze({ ...model.offpeak }),
        peak: Object.freeze({ ...model.peak }),
      }),
    ]))),
  })
}

/**
 * Validate a plain-data book (from the bundle, disk or the official page).
 * Returns an immutable compiled snapshot, or null. No value is coerced.
 */
export function compilePriceBook(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (raw.currency !== 'CNY' || typeof raw.version !== 'string' || raw.version.length === 0 || raw.version.length > 128) return null
  if (typeof raw.verifiedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.verifiedOn)) return null
  if (!Number.isSafeInteger(raw.effectiveFrom) || raw.effectiveFrom <= 0) return null
  if (raw.source !== PRICE_SOURCE_URL) return null
  if (!Array.isArray(raw.providers) || raw.providers.length !== OFFICIAL_PROVIDERS.length
    || !OFFICIAL_PROVIDERS.every((provider, index) => raw.providers[index] === provider)) return null
  if (raw.models === null || typeof raw.models !== 'object' || Array.isArray(raw.models)) return null
  const ids = Object.keys(raw.models)
  if (ids.length === 0 || ids.length > 128) return null
  const models = {}
  const rates = {}
  for (const id of ids) {
    if (!textModel.test(id)) return null
    const model = raw.models[id]
    if (model === null || typeof model !== 'object' || Array.isArray(model)) return null
    const label = typeof model.label === 'string' && model.label.length > 0 && model.label.length <= 96 ? model.label : id
    models[id] = { label, offpeak: {}, peak: {} }
    rates[id] = {}
    for (const tier of RATE_TIERS) {
      if (model[tier] === null || typeof model[tier] !== 'object' || Array.isArray(model[tier])) return null
      for (const field of RATE_FIELDS) {
        if (!validNanoString(model[tier][field])) return null
        models[id][tier][field] = model[tier][field]
        rates[id][tier] ??= {}
        rates[id][tier][field] = BigInt(model[tier][field])
      }
    }
  }
  const book = freezeBook({
    version: raw.version,
    currency: 'CNY',
    unit: 'nano-CNY per token (1 CNY = 1e9)',
    verifiedOn: raw.verifiedOn,
    effectiveFrom: raw.effectiveFrom,
    source: PRICE_SOURCE_URL,
    providers: OFFICIAL_PROVIDERS,
    models,
  })
  return Object.freeze({ book, rates: Object.freeze(rates), fingerprint: fingerprintModels(models) })
}

/** Canonical comparable representation of only the price-bearing fields. */
export function fingerprintModels(models) {
  return JSON.stringify(Object.keys(models).sort().map(id => [
    id,
    RATE_TIERS.map(tier => RATE_FIELDS.map(field => models[id][tier][field]).join(',')).join(';'),
  ]))
}

let priceTimeline = Object.freeze([compilePriceBook(PRICE_BOOK)])

/** Current immutable snapshot timeline, oldest first. */
export function getPriceTimeline() {
  return priceTimeline
}

/** Most recently verified price book (used for cards, labels and totals UI). */
export function getPriceBook() {
  return priceTimeline[priceTimeline.length - 1].book
}

/**
 * Atomically install a validated timeline. Called by the host sync service
 * with bundled data plus snapshots parsed from the official pricing page.
 */
export function installPriceTimeline(books) {
  if (!Array.isArray(books) || books.length === 0) throw new Error('YuanPulse: invalid price timeline')
  const compiled = books.map(compilePriceBook)
  if (compiled.some(item => item === null)) throw new Error('YuanPulse: invalid price snapshot')
  compiled.sort((a, b) => a.book.effectiveFrom - b.book.effectiveFrom)
  for (let i = 1; i < compiled.length; i += 1) {
    if (compiled[i - 1].book.effectiveFrom === compiled[i].book.effectiveFrom) {
      throw new Error('YuanPulse: duplicate price effective time')
    }
  }
  priceTimeline = Object.freeze(compiled)
  return getPriceBook()
}

export function isCount(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/**
 * Validate provider-reported usage and return a normalized immutable copy.
 *
 * The four billing buckets are required. Missing buckets are never replaced
 * by zero: that would silently under-report cache tokens. totalTokens is
 * derived, but when supplied it must agree with the buckets exactly.
 */
export function normalizeUsage(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const inputTokens = raw.inputTokens
  const outputTokens = raw.outputTokens
  const cacheReadTokens = raw.cacheReadTokens
  const cacheWriteTokens = raw.cacheWriteTokens
  if (!isCount(inputTokens) || !isCount(outputTokens)
    || !isCount(cacheReadTokens) || !isCount(cacheWriteTokens)) return null
  const sum = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens
  if (!Number.isSafeInteger(sum)) return null
  if (raw.totalTokens !== undefined) {
    if (!isCount(raw.totalTokens) || raw.totalTokens !== sum) return null
  }
  if (raw.reasoningTokens !== undefined) {
    if (!isCount(raw.reasoningTokens) || raw.reasoningTokens > outputTokens) return null
  }
  return Object.freeze({
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens: sum,
    reasoningTokens: raw.reasoningTokens ?? 0,
  })
}

export function isKnownRoute(provider, model, snapshot = priceTimeline[priceTimeline.length - 1]) {
  return typeof provider === 'string' && typeof model === 'string'
    && OFFICIAL_PROVIDERS.includes(provider)
    && snapshot != null
    && Object.prototype.hasOwnProperty.call(snapshot.rates, model)
}

/** Extract the latest usage sample from a settled assistant stream. */
export function usageOf(event) {
  if (!event || typeof event !== 'object') return undefined
  if (event.type === 'compaction/summary') return event.data?.usage
  if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return undefined
  if (event.data?.usage !== undefined) return event.data.usage
  const stream = event.data?.stream
  if (!Array.isArray(stream)) return undefined
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const record = stream[index]
    if (!record || typeof record !== 'object') continue
    if (record.type === 'chunk' && record.chunk?.type === 'usage') return record.chunk.usage
    if (record.type === 'usage') return record.usage
  }
  return undefined
}

/** YYYY-MM-DD in Beijing for a millisecond instant. */
export function beijingDay(at) {
  return new Date(at + BEIJING_OFFSET_MS).toISOString().slice(0, 10)
}

/** Beijing hour on a 24-hour clock for a millisecond instant. */
export function beijingHour(at) {
  return new Date(at + BEIJING_OFFSET_MS).getUTCHours()
}

/** 0 = Sunday ... 6 = Saturday, in Beijing. */
export function beijingWeekday(at) {
  return new Date(at + BEIJING_OFFSET_MS).getUTCDay()
}

/** Whether the instant falls inside a published weekday peak window. */
export function inPeakWindow(at) {
  const hour = beijingHour(at)
  return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18)
}

/**
 * Classify an instant.
 * kind = 'peak' | 'offpeak' | 'uncertain'
 * Only 'uncertain' during a peak-clock window can become a price interval.
 */
export function classifyTime(at) {
  if (!Number.isSafeInteger(at) || at < 0 || at > 8_640_000_000_000_000) {
    return { kind: 'invalid', day: null, reason: 'time' }
  }
  const day = beijingDay(at)
  const weekday = beijingWeekday(at)
  const possiblePeak = inPeakWindow(at)
  const year = Number(day.slice(0, 4))
  if (weekday === 0 || weekday === 6 || STATUTORY_HOLIDAYS.has(day)) {
    return { kind: 'offpeak', day, reason: 'holiday-or-weekend' }
  }
  if (BRIDGE_WEEKDAYS.has(day) || year > KNOWN_CALENDAR_THROUGH) {
    if (!possiblePeak) return { kind: 'offpeak', day, reason: 'outside-peak-window' }
    return { kind: 'uncertain', day, reason: year > KNOWN_CALENDAR_THROUGH ? 'future-calendar' : 'bridge-weekday' }
  }
  if (possiblePeak) return { kind: 'peak', day, reason: 'weekday-peak' }
  return { kind: 'offpeak', day, reason: 'outside-peak-window' }
}

/** Cost part strings for one exact band. */
export function costAtTier(model, tier, tokens, snapshot = priceTimeline[priceTimeline.length - 1]) {
  const rate = snapshot?.rates?.[model]?.[tier]
  if (!rate) throw new Error(`YuanPulse: unknown price tier ${model}/${tier}`)
  const cache = rate.cache * BigInt(tokens.cacheReadTokens)
  const input = rate.input * BigInt(tokens.inputTokens)
  const output = rate.output * BigInt(tokens.outputTokens)
  return { cache, input, output, total: cache + input + output }
}

/**
 * Price one normalized usage sample at its server receipt time.
 *
 * Returns string-encoded integer nano-CNY so every caller (including a
 * projection view) receives exact, JSON-safe arithmetic results.
 */
export function priceCall(provider, model, tokens, at, timeline = priceTimeline) {
  const base = {
    status: 'unpriced',
    tier: null,
    issue: null,
    at: null,
    costLowNano: '0',
    costHighNano: '0',
    savedLowNano: '0',
    savedHighNano: '0',
    inputLowNano: '0',
    inputHighNano: '0',
    cacheLowNano: '0',
    cacheHighNano: '0',
    outputLowNano: '0',
    outputHighNano: '0',
  }
  if (typeof provider !== 'string' || !OFFICIAL_PROVIDERS.includes(provider)) return { ...base, issue: 'route' }
  const latest = timeline[timeline.length - 1]
  if (!isKnownRoute(provider, model, latest)) return { ...base, issue: 'route' }
  if (tokens.cacheWriteTokens > 0) return { ...base, issue: 'cache-write' }
  const when = classifyTime(at)
  if (when.kind === 'invalid') return { ...base, issue: 'time' }

  const snapshot = timeline.findLast(item => item.book.effectiveFrom <= at) ?? null
  if (snapshot === null) return { ...base, issue: 'out-of-catalog' }
  if (!isKnownRoute(provider, model, snapshot)) return { ...base, issue: 'route' }

  const lowTier = when.kind === 'peak' ? 'peak' : 'offpeak'
  const highTier = when.kind === 'offpeak' ? 'offpeak' : 'peak'
  const low = costAtTier(model, lowTier, tokens, snapshot)
  const high = costAtTier(model, highTier, tokens, snapshot)
  // Savings versus paying the uncached input rate for every prompt token.
  const cacheRead = BigInt(tokens.cacheReadTokens)
  const savedOff = cacheRead * (snapshot.rates[model].offpeak.input - snapshot.rates[model].offpeak.cache)
  const savedPeak = cacheRead * (snapshot.rates[model].peak.input - snapshot.rates[model].peak.cache)
  const savedLow = lowTier === 'peak' ? savedPeak : savedOff
  const savedHigh = highTier === 'peak' ? savedPeak : savedOff
  return {
    status: when.kind === 'uncertain' ? 'range' : 'exact',
    tier: when.kind === 'uncertain' ? 'range' : when.kind,
    issue: null,
    at,
    costLowNano: low.total.toString(),
    costHighNano: high.total.toString(),
    savedLowNano: savedLow.toString(),
    savedHighNano: savedHigh.toString(),
    inputLowNano: low.input.toString(),
    inputHighNano: high.input.toString(),
    cacheLowNano: low.cache.toString(),
    cacheHighNano: high.cache.toString(),
    outputLowNano: low.output.toString(),
    outputHighNano: high.output.toString(),
  }
}
