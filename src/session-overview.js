/**
 * Zero-token, cross-session cost overview.
 *
 * The host already keeps an incremental, integer-exact projection for every
 * session. This module only rolls those existing views into a small read model
 * for the sidebar cost chip and the ledger's session overview. It never
 * creates a session, calls a model, reads prompt content, or returns recent
 * call details. The wire payload deliberately contains only accounting
 * numbers, time bounds, and short per-turn cost history for sparklines.
 */

export const SESSION_ROUTE_PATH = '/yuanpulse/sessions'
export const SESSION_OVERVIEW_SCHEMA = 1
export const SESSION_OVERVIEW_TTL_MS = 10_000
const SPARK_POINTS = 16
const DEFAULT_CONCURRENCY = 4

function nanoDigits(value) {
  return typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value) ? value : '0'
}

function safeCount(value) {
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : 0
}

function safeTime(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * Extract the minimal accounting record from an existing yuanPulse view.
 * Returns null for blank/noise-only sessions.
 */
export function compactSession(id, view) {
  if (!view || typeof view !== 'object' || !view.totals || typeof view.totals !== 'object') return null
  const totals = view.totals
  const calls = safeCount(totals.calls)
  const pricedCalls = safeCount(totals.pricedCalls)
  const unpricedCalls = safeCount(totals.unpricedCalls)
  const gaps = safeCount(view.gaps && view.gaps.total)
  if (calls === 0 && gaps === 0) return null
  const turns = Array.isArray(view.turns) ? view.turns : []
  const trend = turns
    .filter(turn => turn && turn.turn !== null && turn.turn !== undefined
      && safeCount(turn.pricedCalls) > 0
      && (safeTime(turn.lastAt) !== null || safeTime(turn.firstAt) !== null))
    .slice()
    .reverse()
    .slice(-SPARK_POINTS)
    .map(turn => ({
      at: safeTime(turn.lastAt) ?? safeTime(turn.firstAt),
      low: nanoDigits(turn.costLowNano),
      high: nanoDigits(turn.costHighNano),
    }))
  return {
    id: String(id),
    costLowNano: nanoDigits(totals.costLowNano),
    costHighNano: nanoDigits(totals.costHighNano),
    pricedCalls,
    unpricedCalls,
    gaps,
    totalTokens: safeCount(totals.totalTokens),
    firstAt: safeTime(view.firstAt),
    lastAt: safeTime(view.lastAt),
    trend,
  }
}

export function overviewSortKey(session) {
  return {
    high: BigInt(nanoDigits(session.costHighNano)),
    low: BigInt(nanoDigits(session.costLowNano)),
    lastAt: session.lastAt || 0,
  }
}

function compareExpensive(a, b) {
  const ak = overviewSortKey(a)
  const bk = overviewSortKey(b)
  if (ak.high !== bk.high) return ak.high > bk.high ? -1 : 1
  if (ak.low !== bk.low) return ak.low > bk.low ? -1 : 1
  if (ak.lastAt !== bk.lastAt) return bk.lastAt - ak.lastAt
  return akString(a.id).localeCompare(akString(b.id))
}

function akString(value) {
  return String(value)
}

async function mapLimited(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  async function lane() {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await worker(items[index], index)
    }
  }
  const lanes = []
  const count = Math.min(items.length, Math.max(1, Math.min(8, Math.floor(limit) || 1)))
  for (let i = 0; i < count; i++) lanes.push(lane())
  await Promise.all(lanes)
  return results
}

function disposeLease(lease) {
  if (!lease) return
  try {
    if (typeof lease[Symbol.dispose] === 'function') lease[Symbol.dispose]()
    else if (typeof lease.dispose === 'function') lease.dispose()
  } catch (error) {
    // A read-only observation failed to release; it must not poison the rollup.
  }
}

function viewOfLease(lease) {
  return lease && lease.projections && lease.projections.values
    ? lease.projections.values.yuanPulse
    : undefined
}

function jsonBytes(value) {
  return JSON.stringify(value)
}

/**
 * @param {object} options
 * @param {{ listSessions: Function, observeSession: Function }} options.query
 * @param {() => number} [options.now]
 * @param {number} [options.ttlMs]
 * @param {number} [options.concurrency]
 */
export function createSessionOverview(options = {}) {
  const { query, now = Date.now, ttlMs = SESSION_OVERVIEW_TTL_MS, concurrency = DEFAULT_CONCURRENCY } = options
  if (!query || typeof query.listSessions !== 'function' || typeof query.observeSession !== 'function') {
    throw new TypeError('sessionQuery.listSessions and observeSession are required')
  }
  let cache = null
  let cacheAt = 0
  let inFlight = null

  async function collect() {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(8_000)
      : undefined
    const listed = await query.listSessions(signal)
    const records = Array.isArray(listed) ? listed : []
    let skipped = 0
    const attempts = await mapLimited(records, concurrency, async record => {
      const id = record && record.header && record.header.id !== undefined
        ? record.header.id
        : (record && record.id !== undefined ? record.id : null)
      if (id === null || id === undefined) return null
      let lease
      try {
        lease = await query.observeSession(id, { projectionMode: 'all', signal })
        return compactSession(id, viewOfLease(lease))
      } catch (error) {
        skipped++
        return null
      } finally {
        disposeLease(lease)
      }
    })
    const sessions = attempts.filter(Boolean).sort(compareExpensive)
    return {
      schema: SESSION_OVERVIEW_SCHEMA,
      generatedAt: now(),
      totalListed: records.length,
      skipped,
      sessions,
    }
  }

  async function get(force = false) {
    const current = now()
    if (cache !== null && !force && current - cacheAt < ttlMs) return cache
    if (inFlight !== null) return inFlight
    const work = (async () => {
      const next = await collect()
      cache = next
      cacheAt = now()
      return next
    })()
    inFlight = work
    try {
      return await work
    } finally {
      if (inFlight === work) inFlight = null
    }
  }

  function jsonResponse(status, body) {
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    return new Response(body, { status, headers })
  }

  async function handleRequest(request) {
    const method = request && request.method ? String(request.method).toUpperCase() : 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
      return jsonResponse(405, jsonBytes({ schema: SESSION_OVERVIEW_SCHEMA, error: 'method-not-allowed' }))
    }
    let force = false
    try {
      if (request && request.url) {
        const url = new URL(request.url, 'http://yuanpulse.local')
        force = url.searchParams.get('refresh') === '1'
      }
    } catch (error) {
      force = false
    }
    let body
    try {
      body = jsonBytes(await get(force))
    } catch (error) {
      return jsonResponse(503, jsonBytes({ schema: SESSION_OVERVIEW_SCHEMA, error: 'overview-unavailable' }))
    }
    if (method === 'HEAD') {
      const response = jsonResponse(200, null)
      response.headers.set('Content-Length', String(new TextEncoder().encode(body).byteLength))
      return response
    }
    return jsonResponse(200, body)
  }

  return {
    get,
    handleRequest,
    invalidate() {
      cache = null
      cacheAt = 0
    },
    peek() {
      return cache
    },
  }
}
