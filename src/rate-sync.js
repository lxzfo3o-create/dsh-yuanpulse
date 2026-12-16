/**
 * Live pricing sync for YuanPulse.
 *
 * The only network request this module can make is an unauthenticated,
 * read-only GET for DeepSeek's public Chinese pricing Markdown page. It never
 * touches the model API, never sends usage/session data, and keeps the last
 * cryptographically valid snapshot when the network or page format changes.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  OFFICIAL_PROVIDERS,
  PRICE_BOOK,
  PRICE_SOURCE_URL,
  beijingDay,
  compilePriceBook,
  fingerprintModels,
  getPriceBook,
  getPriceTimeline,
  installPriceTimeline,
} from './pricing.js'

export const RATE_ROUTE_PATH = '/yuanpulse/rates'
export const OFFICIAL_PRICING_URL = 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md'
export const RATE_SYNC_SCHEMA = 1
export const DEFAULT_POLL_MS = 15 * 60 * 1000
export const MIN_REFRESH_GAP_MS = 30 * 1000
const REQUEST_TIMEOUT_MS = 15_000
const MAX_BODY_BYTES = 512 * 1024
const MAX_CACHE_BYTES = 512 * 1024
const MAX_SNAPSHOTS = 128
const RATE_FIELDS = ['cache', 'input', 'output']
const RATE_TIERS = ['offpeak', 'peak']
const MODEL_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/

export class RateParseError extends Error {
  constructor(reason) {
    super(`YuanPulse rate parse: ${reason}`)
    this.name = 'RateParseError'
    this.code = reason
  }
}

function parseError(reason) {
  throw new RateParseError(reason)
}

function tableCells(line) {
  const trimmed = line.trim()
  if (!trimmed.startsWith('|')) return null
  const parts = trimmed.split('|')
  parts.shift()
  if (trimmed.endsWith('|')) parts.pop()
  return parts.map(value => value.trim())
}

function unadorned(cell) {
  let value = cell.trim()
  for (;;) {
    const match = value.match(/^(\*\*|__)([\s\S]+)\1$/)
    if (!match) return value
    value = match[2].trim()
  }
}

function headerModelId(cell) {
  const value = unadorned(cell).replace(/\s+/g, '').replace(/\(\d+\)$/, '')
  return MODEL_ID.test(value) ? value : null
}

/** Convert a yuan-per-million-tokens decimal to integer nano-CNY/token. */
export function parseOfficialUnitPrice(value) {
  const compact = unadorned(value).replace(/\s+/g, '')
  const match = compact.match(/^([0-9]+(?:\.[0-9]+)?)元$/)
  if (!match) parseError('unsupported-currency-or-price')
  const [whole, rawFraction = ''] = match[1].split('.')
  const fraction = rawFraction.replace(/0+$/, '')
  if (fraction.length > 3) parseError('price-precision')
  // yuan / 1M tokens × 1e9 nano / yuan ÷ 1e6 = yuan × 1000 nano / token
  const nano = BigInt(whole) * 1000n + BigInt((fraction + '000').slice(0, 3))
  if (nano > 10n ** 18n) parseError('price-out-of-range')
  return nano.toString()
}

function priceBucket(category) {
  const compact = unadorned(category).replace(/\s+/g, '')
  if (compact.includes('缓存命中')) return 'cache'
  if (compact.includes('缓存未命中')) return 'input'
  if (compact.includes('输出')) return 'output'
  return null
}

function priceTier(tier) {
  const compact = unadorned(tier).replace(/\s+/g, '')
  if (compact.includes('空闲')) return 'offpeak'
  if (compact.includes('高峰')) return 'peak'
  return null
}

/**
 * Parse the Chinese official pricing Markdown. Only explicit CNY rows are
 * accepted; USD tables, HTML pages, missing buckets or unknown price rows
 * are rejected so a format change can never be converted into guessed rates.
 */
export function parseOfficialPricing(markdown) {
  if (typeof markdown !== 'string' || markdown.length === 0) parseError('empty-document')
  if (markdown.length > MAX_BODY_BYTES) parseError('too-large')
  const lines = markdown.split(/\r?\n/)
  let header = null
  for (const line of lines) {
    const cells = tableCells(line)
    if (!cells || cells.length < 3 || unadorned(cells[0]) !== '模型') continue
    const columns = new Map()
    for (let index = 1; index < cells.length; index += 1) {
      const id = headerModelId(cells[index])
      if (id !== null) {
        if (columns.has(id)) parseError('duplicate-model-column')
        columns.set(index, id)
      }
    }
    if (columns.size < 2 || ![...columns.values()].includes('deepseek-flash')) continue
    if (header !== null) parseError('ambiguous-model-table')
    header = { length: cells.length, columns }
  }
  if (header === null) parseError('model-table-not-found')

  const models = {}
  for (const id of header.columns.values()) {
    models[id] = { offpeak: {}, peak: {} }
  }
  let priceRows = 0
  for (const line of lines) {
    const cells = tableCells(line)
    if (!cells || !unadorned(cells[0]).replace(/\s+/g, '').startsWith('价格')) continue
    priceRows += 1
    if (cells.length !== header.length) parseError('price-row-width')
    const bucket = priceBucket(cells[1])
    const tier = priceTier(cells[2])
    if (bucket === null) parseError('unknown-price-category')
    if (tier === null) parseError('unknown-price-tier')
    for (const [index, id] of header.columns) {
      const value = parseOfficialUnitPrice(cells[index])
      if (Object.prototype.hasOwnProperty.call(models[id][tier], bucket)) {
        parseError('duplicate-price-cell')
      }
      models[id][tier][bucket] = value
    }
  }
  if (priceRows === 0) parseError('price-table-not-found')
  for (const id of Object.keys(models)) {
    for (const tier of RATE_TIERS) {
      for (const field of RATE_FIELDS) {
        if (typeof models[id][tier][field] !== 'string') parseError('missing-price-cell')
      }
    }
  }

  // The page's footnote keeps two legacy names billable at Flash rates. Only
  // add those aliases when the current footnote still says so.
  const flashNote = lines.filter(line => line.includes('旧模型名') && line.includes('Flash') && line.includes('价格')).join('\n')
  for (const alias of ['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp']) {
    if (flashNote.includes('`' + alias + '`') && models['deepseek-flash']) {
      models[alias] = {
        offpeak: { ...models['deepseek-flash'].offpeak },
        peak: { ...models['deepseek-flash'].peak },
      }
    }
  }
  return models
}

function displayLabel(id) {
  if (PRICE_BOOK.models[id]?.label) return PRICE_BOOK.models[id].label
  return id.replace(/^deepseek[-_]/, 'DeepSeek ')
    .split(/[-_]/)
    .map(part => part.length <= 3 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1))
    .join(' ')
}

function bookFromParsed(models, effectiveFrom) {
  const previous = getPriceBook().models
  const shaped = {}
  for (const id of Object.keys(models)) {
    shaped[id] = {
      label: previous[id]?.label ?? displayLabel(id),
      offpeak: { ...models[id].offpeak },
      peak: { ...models[id].peak },
    }
  }
  const fingerprint = createHash('sha256').update(fingerprintModels(shaped)).digest('hex').slice(0, 12)
  const compiled = compilePriceBook({
    version: `official-${effectiveFrom}-${fingerprint}`,
    currency: 'CNY',
    unit: 'nano-CNY per token (1 CNY = 1e9)',
    verifiedOn: beijingDay(effectiveFrom),
    effectiveFrom,
    source: PRICE_SOURCE_URL,
    providers: [...OFFICIAL_PROVIDERS],
    models: shaped,
  })
  if (compiled === null) parseError('invalid-book')
  return compiled.book
}

export function defaultRateCachePath(env = process.env) {
  const dshHome = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim() !== ''
    ? env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(dshHome, 'storages', 'yuanpulse', 'rates.json')
}

function optionalText(value, max = 512) {
  return value === null || value === undefined ? null : String(value).slice(0, max)
}

function parseCached(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw) || raw.schema !== RATE_SYNC_SCHEMA) return null
  if (!Array.isArray(raw.snapshots) || raw.snapshots.length > MAX_SNAPSHOTS) return null
  const snapshots = []
  let previousAt = PRICE_BOOK.effectiveFrom
  for (const item of raw.snapshots) {
    const compiled = compilePriceBook(item)
    if (compiled === null || compiled.book.effectiveFrom <= previousAt) return null
    previousAt = compiled.book.effectiveFrom
    snapshots.push(compiled.book)
  }
  const checkedAt = raw.lastSuccessAt === null || raw.lastSuccessAt === undefined ? null : raw.lastSuccessAt
  const changedAt = raw.lastChangedAt === null || raw.lastChangedAt === undefined ? null : raw.lastChangedAt
  if (checkedAt !== null && !Number.isSafeInteger(checkedAt)) return null
  if (changedAt !== null && !Number.isSafeInteger(changedAt)) return null
  return {
    snapshots,
    etag: typeof raw.etag === 'string' ? raw.etag.slice(0, 512) : null,
    lastModified: typeof raw.lastModified === 'string' ? raw.lastModified.slice(0, 512) : null,
    lastSuccessAt: checkedAt,
    lastChangedAt: changedAt,
  }
}

function jsonResponse(status, body, extra = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store, max-age=0',
      'x-content-type-options': 'nosniff',
      ...extra,
    },
  })
}

/**
 * Create the host-side live catalog service.
 *
 * All effects are injected so tests can exercise conditional HTTP, malformed
 * pages, failures and persistence without touching the real network or disk.
 */
export function createRateSync(options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const now = options.now ?? (() => Date.now())
  const filePath = options.filePath === undefined ? defaultRateCachePath() : options.filePath
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS
  const minRefreshGapMs = options.minRefreshGapMs ?? MIN_REFRESH_GAP_MS
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
  const cache = {
    snapshots: [],
    etag: null,
    lastModified: null,
    lastSuccessAt: null,
    lastChangedAt: null,
  }
  let initialized = false
  let initializedPromise = null
  let lastAttemptAt = null
  let lastError = null
  let storageError = null
  let inFlight = null
  let timer = null
  let currentAbort = null
  let stopped = false

  async function loadCache() {
    if (filePath === null) return
    try {
      const bytes = await readFile(filePath)
      if (bytes.byteLength > MAX_CACHE_BYTES) throw new Error('too-large')
      const loaded = parseCached(JSON.parse(bytes.toString('utf8')))
      if (loaded === null) throw new Error('invalid')
      Object.assign(cache, loaded)
    } catch (error) {
      if (error?.code !== 'ENOENT') storageError = 'cache-ignored'
    }
  }

  async function init() {
    if (initialized) return
    if (initializedPromise !== null) return initializedPromise
    initializedPromise = (async () => {
      await loadCache()
      installPriceTimeline([PRICE_BOOK, ...cache.snapshots])
      initialized = true
    })()
    try {
      await initializedPromise
    } catch (error) {
      initializedPromise = null
      throw error
    }
  }

  async function persist() {
    if (filePath === null) return true
    const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`
    try {
      await mkdir(dirname(filePath), { recursive: true })
      await writeFile(temporary, JSON.stringify({ schema: RATE_SYNC_SCHEMA, ...cache }), { encoding: 'utf8', mode: 0o600 })
      await rename(temporary, filePath)
      storageError = null
      return true
    } catch {
      storageError = 'storage-write'
      await unlink(temporary).catch(() => {})
      return false
    }
  }

  function publicStatus() {
    const book = getPriceBook()
    let state = 'pending'
    if (inFlight !== null) state = 'checking'
    else if (lastError !== null) state = 'error'
    else if (cache.lastSuccessAt !== null) state = 'live'
    return {
      schemaVersion: RATE_SYNC_SCHEMA,
      state,
      checking: inFlight !== null,
      attemptedAt: lastAttemptAt,
      checkedAt: cache.lastSuccessAt,
      changedAt: cache.lastChangedAt,
      error: lastError,
      storageError,
      revision: book.version,
      timelineCount: getPriceTimeline().length,
      catalog: book,
      timeline: getPriceTimeline().map(item => item.book),
    }
  }

  async function runSync(force, expectedNow) {
    let dirty = false
    const controller = new AbortController()
    currentAbort = controller
    try {
      const headers = {
        accept: 'text/markdown; charset=utf-8, text/plain; q=0.9',
        'user-agent': 'yuanpulse-rate-sync/1.0 (read-only local DSH pricing check)',
      }
      if (cache.etag !== null) headers['if-none-match'] = cache.etag
      if (cache.lastModified !== null) headers['if-modified-since'] = cache.lastModified
      const signal = typeof AbortSignal.any === 'function'
        ? AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)])
        : controller.signal
      let response
      try {
        response = await fetchImpl(OFFICIAL_PRICING_URL, {
          method: 'GET',
          headers,
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal,
        })
      } catch (error) {
        lastError = error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : 'network'
        return
      }
      if (response.status === 304) {
        cache.lastSuccessAt = expectedNow
        lastError = null
        dirty = true
        return
      }
      if (response.status !== 200) {
        lastError = `http-${response.status}`
        return
      }
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
      if (!contentType.startsWith('text/markdown') && !contentType.startsWith('text/plain')) {
        lastError = 'unexpected-response'
        return
      }
      const contentLength = Number(response.headers.get('content-length'))
      if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
        lastError = 'too-large'
        return
      }
      const document = await response.text()
      if (Buffer.byteLength(document, 'utf8') > MAX_BODY_BYTES) {
        lastError = 'too-large'
        return
      }
      let parsed
      try {
        parsed = parseOfficialPricing(document)
      } catch {
        lastError = 'invalid-prices'
        return
      }
      const current = getPriceBook()
      if (fingerprintModels(parsed) !== fingerprintModels(current.models)) {
        const effectiveFrom = Math.max(expectedNow, current.effectiveFrom + 1)
        const next = bookFromParsed(parsed, effectiveFrom)
        cache.snapshots.push(next)
        if (cache.snapshots.length > MAX_SNAPSHOTS) cache.snapshots.shift()
        installPriceTimeline([PRICE_BOOK, ...cache.snapshots])
        cache.lastChangedAt = effectiveFrom
      }
      cache.etag = optionalText(response.headers.get('etag'))
      cache.lastModified = optionalText(response.headers.get('last-modified'))
      cache.lastSuccessAt = expectedNow
      lastError = null
      dirty = true
    } finally {
      currentAbort = null
      // In-flight status stays "checking" until persistence settles so clients
      // polling this endpoint do not briefly see an old catalog mid-commit.
      if (dirty) await persist()
    }
  }

  async function sync({ force = false } = {}) {
    await init()
    if (inFlight !== null) return inFlight
    const attemptedNow = now()
    if (!force && lastAttemptAt !== null && attemptedNow - lastAttemptAt < minRefreshGapMs) return publicStatus()
    lastAttemptAt = attemptedNow
    const promise = (async () => {
      try {
        await runSync(force, attemptedNow)
      } catch {
        // runSync converts expected transport and format failures internally;
        // this guard prevents a malformed dependency response from escaping.
        lastError = 'network'
      } finally {
        inFlight = null
      }
      return publicStatus()
    })()
    inFlight = promise
    return promise
  }

  function stop() {
    stopped = true
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
    currentAbort?.abort()
  }

  function start() {
    if (timer !== null) return stop
    stopped = false
    timer = setInterval(() => {
      if (!stopped) void sync({ force: true }).catch(() => {})
    }, pollMs)
    timer.unref?.()
    return stop
  }

  async function handleRequest(request) {
    const url = new URL(request.url)
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return jsonResponse(405, { error: 'method-not-allowed' }, { allow: 'GET, HEAD' })
    }
    if (url.pathname !== RATE_ROUTE_PATH) return jsonResponse(404, { error: 'not-found' })
    if (url.searchParams.get('refresh') === '1') {
      await init()
      // Opening the ledger should stay polite (30 s minimum gap), while an
      // explicit “Check now” by the user must not be held back by that gap.
      void sync({ force: url.searchParams.get('force') === '1' }).catch(() => {})
      // Let sync pass its short init await so the response truthfully says
      // "checking" whenever a check is actually in flight.
      await Promise.resolve()
      await Promise.resolve()
    }
    return jsonResponse(200, request.method === 'HEAD' ? null : publicStatus())
  }

  return {
    init,
    sync,
    start,
    stop,
    status: publicStatus,
    handleRequest,
    /** Test/diagnostic hook: never part of the HTTP response. */
    _cache: cache,
  }
}
