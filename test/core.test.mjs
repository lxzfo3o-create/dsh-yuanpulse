import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PRICE_BOOK,
  PRICE_EFFECTIVE_FROM,
  beijingDay,
  beijingHour,
  classifyTime,
  costAtTier,
  isKnownRoute,
  normalizeUsage,
  priceCall,
  usageOf,
} from '../src/pricing.js'
import {
  PROJECTION_KEY,
  PROJECTION_VERSION,
  parseState,
  yuanPulseProjection,
} from '../src/projection.js'

const T = (iso) => Date.parse(iso)
const PROJ = yuanPulseProjection
const apply = (state, event) => PROJ.apply(state, event)
const view = (state) => PROJ.wire.view(state)
const bi = (value) => BigInt(value)
const yuan = (nano) => Number(nano) / 1e9

function usage(overrides = {}) {
  const u = { inputTokens: 1000, cacheReadTokens: 500, cacheWriteTokens: 0, outputTokens: 200, ...overrides }
  u.totalTokens = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens + u.outputTokens
  return u
}

let seq = 1
function ev(type, data, time = T('2026-12-15T10:00:00+08:00')) {
  return { type, seq: seq++, time, data }
}

function assistant(overrides = {}, type = 'assistant/message') {
  const data = {
    turn: 1,
    step: 1,
    message: { role: 'assistant', source: { kind: 'model', provider: 'deepseek-official', model: 'deepseek-flash' } },
    usage: usage(),
    stream: [],
    ...overrides,
  }
  return ev(type, data)
}

function runTurn(state, u, time, route = {}) {
  const turn = state.step?.turn ?? 1
  const step = state.step?.step ?? 1
  return apply(state, ev('assistant/message', {
    turn,
    step,
    message: { source: { provider: 'deepseek-official', model: 'deepseek-flash', ...route } },
    usage: u,
  }, time))
}

/* ------------------------------- price book ------------------------------- */

test('price book is transparent, immutable and carries no BigInt on the wire', () => {
  assert.equal(PROJ.key, 'yuanPulse')
  assert.equal(PROJ.stateVersion, 2)
  assert.equal(PRICE_BOOK.version, 'cny-2026-12-15')
  assert.equal(PRICE_BOOK.models['deepseek-flash'].offpeak.cache, '20')
  assert.equal(PRICE_BOOK.models['deepseek-flash'].peak.input, '2000')
  assert.equal(PRICE_BOOK.models['deepseek-v4-pro'].offpeak.output, '13500')
  assert.equal(PRICE_BOOK.currency, 'CNY')
  assert.throws(() => { PRICE_BOOK.version = 'fake' }, TypeError)
  assert.doesNotThrow(() => JSON.stringify(PRICE_BOOK))
  assert.equal(Object.keys(PRICE_BOOK.models).length, 4)
})

test('known official routes and rate lookup', () => {
  for (const provider of ['deepseek-official', 'deepseek', 'deepseek-account']) {
    assert.equal(isKnownRoute(provider, 'deepseek-flash'), true)
    assert.equal(isKnownRoute(provider, 'deepseek-v4-pro'), true)
  }
  assert.equal(isKnownRoute('openrouter', 'deepseek-flash'), false)
  assert.equal(isKnownRoute('deepseek-official', 'deepseek-chat'), false)
  assert.equal(isKnownRoute('deepseek-official', 'toString'), false)
  assert.throws(() => costAtTier('deepseek-chat', 'offpeak', normalizeUsage(usage())), /unknown price tier/)
})

test('integer nano-CNY matches the real provider receipt to the last digit', () => {
  const real = { inputTokens: 83922, cacheReadTokens: 205952, cacheWriteTokens: 0, outputTokens: 3555, totalTokens: 293429 }
  const tokens = normalizeUsage(real)
  const price = priceCall('deepseek-official', 'deepseek-flash', tokens, T('2026-12-15T19:11:00+08:00'))
  assert.equal(price.status, 'exact')
  assert.equal(price.tier, 'offpeak')
  assert.equal(price.costLowNano, '102261040')
  assert.equal(price.costHighNano, '102261040')
  assert.equal(yuan(price.costLowNano), 0.10226104)
})

test('linear pricing by every bucket at published rates', () => {
  const tokens = normalizeUsage({ inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 1_000_000, cacheWriteTokens: 0 })
  const clear = T('2026-12-16T10:00:00+08:00') // Wednesday, peak
  const night = T('2026-12-16T22:00:00+08:00')
  const peakFlash = priceCall('deepseek-official', 'deepseek-flash', tokens, clear)
  const offFlash = priceCall('deepseek-official', 'deepseek-flash', tokens, night)
  const peakPro = priceCall('deepseek-official', 'deepseek-v4-pro', tokens, clear)
  const offPro = priceCall('deepseek-official', 'deepseek-v4-pro', tokens, night)
  assert.equal(peakFlash.costLowNano, '10040000000') // ¥10.04
  assert.equal(peakFlash.costHighNano, '10040000000')
  assert.equal(offFlash.costLowNano, '5020000000') // ¥5.02
  assert.equal(offFlash.costHighNano, '5020000000')
  assert.equal(peakPro.costHighNano, '36300000000') // ¥36.30
  assert.equal(offPro.costHighNano, '18150000000') // ¥18.15
  assert.equal(peakFlash.savedLowNano, '1960000000') // ¥1.96
  assert.equal(offFlash.savedLowNano, '980000000') // ¥0.98
  assert.equal(offFlash.savedHighNano, '980000000')
  assert.equal(peakFlash.savedLowNano, peakFlash.savedHighNano)
  for (const p of [peakFlash, offFlash, peakPro, offPro]) {
    assert.equal(bi(p.inputLowNano) + bi(p.cacheLowNano) + bi(p.outputLowNano), bi(p.costLowNano))
    assert.equal(bi(p.inputHighNano) + bi(p.cacheHighNano) + bi(p.outputHighNano), bi(p.costHighNano))
  }
})

test('peak boundaries are half-open in Beijing time', () => {
  const cases = [
    ['2026-12-15T08:59:59+08:00', 'offpeak'],
    ['2026-12-15T09:00:00+08:00', 'peak'],
    ['2026-12-15T11:59:59.999+08:00', 'peak'],
    ['2026-12-15T12:00:00+08:00', 'offpeak'],
    ['2026-12-15T13:59:59.999+08:00', 'offpeak'],
    ['2026-12-15T14:00:00+08:00', 'peak'],
    ['2026-12-15T17:59:59.999+08:00', 'peak'],
    ['2026-12-15T18:00:00+08:00', 'offpeak'],
  ]
  for (const [iso, kind] of cases) {
    assert.equal(classifyTime(T(iso)).kind, kind, iso)
  }
  assert.equal(beijingDay(T('2026-12-15T18:00:00+08:00')), '2026-12-15')
  assert.equal(beijingDay(T('2026-12-15T18:00:00Z')), '2026-12-16')
  assert.equal(beijingHour(T('2026-12-15T10:00:00+08:00')), 10)
})

test('weekends, certain holidays, ambiguous bridge weekdays and future calendars', () => {
  assert.equal(classifyTime(T('2026-12-19T10:00:00+08:00')).kind, 'offpeak') // Saturday
  assert.equal(classifyTime(T('2026-10-01T10:00:00+08:00')).kind, 'offpeak') // National Day statutory
  assert.equal(classifyTime(T('2026-10-05T10:00:00+08:00')).kind, 'uncertain') // weekday inside break, outside statutory core
  assert.equal(classifyTime(T('2026-10-05T20:00:00+08:00')).kind, 'offpeak')
  assert.equal(classifyTime(T('2027-02-10T11:00:00+08:00')).kind, 'uncertain')
  assert.equal(classifyTime(T('2028-01-05T10:00:00+08:00')).kind, 'uncertain') // Wednesday, unknown future holiday map
  assert.equal(classifyTime(T('2028-01-08T10:00:00+08:00')).kind, 'offpeak') // Saturday

  const tokens = normalizeUsage(usage())
  const bridge = priceCall('deepseek-official', 'deepseek-flash', tokens, T('2026-10-05T10:00:00+08:00'))
  assert.equal(bridge.status, 'range')
  assert.equal(bridge.tier, 'range')
  assert.equal(bi(bridge.costLowNano) < bi(bridge.costHighNano), true)
  assert.equal(bi(bridge.costLowNano) * 2n, bi(bridge.costHighNano))
  const bridgeNight = priceCall('deepseek-official', 'deepseek-flash', tokens, T('2026-10-05T20:00:00+08:00'))
  assert.equal(bridgeNight.status, 'exact')
  assert.equal(bridgeNight.tier, 'offpeak')
  assert.equal(bridgeNight.costLowNano, bridgeNight.costHighNano)
  const futureNight = priceCall('deepseek-official', 'deepseek-flash', tokens, T('2028-01-05T20:00:00+08:00'))
  assert.equal(futureNight.status, 'exact')
})

test('uncertain calls price the entire amount as an interval and never mislabel it exact', () => {
  const tokens = normalizeUsage({ inputTokens: 1000, cacheReadTokens: 500, outputTokens: 200, cacheWriteTokens: 0 })
  const range = priceCall('deepseek-official', 'deepseek-flash', tokens, T('2026-10-05T10:00:00+08:00'))
  assert.equal(range.status, 'range')
  assert.equal(range.costLowNano, costAtTier('deepseek-flash', 'offpeak', tokens).total.toString())
  assert.equal(range.costHighNano, costAtTier('deepseek-flash', 'peak', tokens).total.toString())
  assert.equal(bi(range.savedLowNano), BigInt(range.savedHighNano) / 2n)
  assert.equal(range.inputLowNano, '1000000')
  assert.equal(range.inputHighNano, '2000000')
})

test('unpriceable conditions are explicit, never zero-cost counterfeit estimates', () => {
  const tokens = normalizeUsage(usage())
  const old = priceCall('deepseek-official', 'deepseek-flash', tokens, PRICE_EFFECTIVE_FROM - 1)
  assert.equal(old.status, 'unpriced')
  assert.equal(old.issue, 'out-of-catalog')
  assert.equal(old.costLowNano, '0')
  assert.equal(old.costHighNano, '0')
  const unknown = priceCall('acme', 'deepseek-flash', tokens, T('2026-12-15T10:00:00+08:00'))
  assert.equal(unknown.issue, 'route')
  const cacheWrite = priceCall('deepseek-official', 'deepseek-flash', normalizeUsage(usage({ cacheWriteTokens: 5 })), T('2026-12-15T10:00:00+08:00'))
  assert.equal(cacheWrite.issue, 'cache-write')
  assert.equal(cacheWrite.status, 'unpriced')
  for (const bad of [NaN, null, undefined, -1, 1.5, 9e18]) {
    assert.equal(priceCall('deepseek-official', 'deepseek-flash', tokens, bad).issue, 'time')
  }
  assert.equal(priceCall('deepseek-official', 'deepseek-flash', normalizeUsage(usage({ inputTokens: 0, cacheReadTokens: 0, outputTokens: 0 })), T('2026-12-15T10:00:00+08:00')).costHighNano, '0')
})

test('usage validation rejects malformed receipts and never invents missing buckets', () => {
  assert.deepEqual(normalizeUsage({ inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 0 }), {
    inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 0, totalTokens: 6, reasoningTokens: 0,
  })
  const missing = [
    null, undefined, [], {},
    { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3 }, // cacheWrite missing
    { inputTokens: 1, outputTokens: 2, cacheWriteTokens: 0 }, // cacheRead missing
    { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 0, totalTokens: 7 },
    usage({ inputTokens: -1 }), usage({ outputTokens: 1.2 }), usage({ cacheReadTokens: Infinity }),
    usage({ inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 1 }),
    { ...usage(), reasoningTokens: 999999 },
    { ...usage(), reasoningTokens: -1 },
  ]
  for (const raw of missing) assert.equal(normalizeUsage(raw), null, JSON.stringify(raw))
  const frozen = normalizeUsage({ ...usage(), reasoningTokens: 50, totalTokens: 1700 })
  assert.equal(frozen.reasoningTokens, 50)
  assert.equal(Object.isFrozen(frozen), true)
})

test('usageOf prefers settled usage, then the last streamed usage chunk', () => {
  const u = usage()
  assert.equal(usageOf({ type: 'assistant/message', data: { usage: u } }), u)
  assert.deepEqual(usageOf({ type: 'assistant/attempt', data: { stream: [
    { type: 'chunk', chunk: { type: 'usage', usage: { outputTokens: 1 } } },
    { type: 'chunk', chunk: { type: 'text', text: 'ignored' } },
    { type: 'chunk', chunk: { type: 'usage', usage: { outputTokens: 2 } } },
  ] } }).outputTokens, 2)
  assert.equal(usageOf({ type: 'assistant/message', data: { usage: null, stream: [] } }), null)
  assert.equal(usageOf({ type: 'assistant/attempt', data: { stream: [] } }), undefined)
  assert.equal(usageOf({ type: 'compaction/summary', data: { usage: u } }), u)
  assert.equal(usageOf({ type: 'user/message', data: { usage: u } }), undefined)
})

/* ------------------------------- projection ------------------------------- */

test('empty projection is valid, fully zeroed and roundtrips parseState', () => {
  seq = 1
  const state = PROJ.init()
  assert.doesNotThrow(() => parseState(state))
  assert.deepEqual(parseState(JSON.parse(JSON.stringify(state))), state)
  const v = view(state)
  assert.equal(v.totals.calls, 0)
  assert.equal(v.totals.costLowNano, '0')
  assert.equal(v.totals.unreported, 0)
  assert.deepEqual(v.gaps, { interrupted: 0, messages: 0, attempts: 0, invalid: 0, title: 0, webSearch: 0, other: 0, total: 0 })
  assert.deepEqual(v.turns, [])
  assert.deepEqual(v.recent, [])
  assert.equal(v.firstAt, null)
  assert.equal(v.lastAt, null)
  assert.equal(v.price.version, PRICE_BOOK.version)
})

test('unrelated events return the same state reference', () => {
  const state = PROJ.init()
  for (const type of ['user/message', 'tool/call', 'tool/result', 'assistant/delta', 'system/notice']) {
    assert.equal(apply(state, ev(type, {})), state)
  }
  assert.equal(apply(state, null), state)
  const brokenSettlement = apply(state, { type: 'assistant/message', seq: 1, time: 1, data: null })
  assert.equal(brokenSettlement.unreported, 1)
  assert.equal(brokenSettlement.calls.length, 0)
})

test('request/header supports flat runtime shape and nested schema, and routes failed attempts', () => {
  let state = PROJ.init()
  state = apply(state, ev('turn/start', { turn: 1 }))
  state = apply(state, ev('step/start', { turn: 1, step: 1 }))
  state = apply(state, ev('request/header', { provider: 'deepseek-official', model: 'deepseek-flash' }))
  assert.deepEqual(state.route, { turn: 1, step: 1, provider: 'deepseek-official', model: 'deepseek-flash' })
  const failed = ev('assistant/attempt', {
    turn: 1, step: 1,
    stream: [{ type: 'chunk', chunk: { type: 'usage', usage: usage({ inputTokens: 100 }) } }],
  }, T('2026-12-15T10:00:00+08:00'))
  state = apply(state, failed)
  assert.equal(view(state).totals.calls, 1)
  assert.equal(view(state).totals.exactCalls, 1)
  assert.equal(view(state).recent[0].pricing, 'exact')
  assert.equal(view(state).recent[0].model, 'deepseek-flash')

  let nested = apply(PROJ.init(), ev('step/start', { turn: 2, step: 4 }))
  nested = apply(nested, ev('request/header', { header: { config: { provider: 'deepseek-official', model: 'deepseek-v4-pro' } } }))
  assert.deepEqual(nested.route, { turn: 2, step: 4, provider: 'deepseek-official', model: 'deepseek-v4-pro' })
  // A header from another step never leaks into this attempt's price lookup.
  nested = apply(nested, ev('assistant/attempt', { turn: 2, step: 5, stream: [] }))
  assert.equal(parseState(nested).unreported, 1)
})

test('a valid assistant/message uses its own source and updates totals and first/last time', () => {
  seq = 1
  let state = PROJ.init()
  const time = T('2026-12-15T19:11:00+08:00')
  state = runTurn(state, usage({ inputTokens: 83922, cacheReadTokens: 205952, outputTokens: 3555 }), T('2026-12-15T19:11:00+08:00'))
  assert.equal(state.activeTurn, null)
  const v = view(state)
  assert.equal(v.totals.calls, 1)
  assert.equal(v.totals.exactCalls, 1)
  assert.equal(v.totals.costLowNano, '102261040')
  assert.equal(v.totals.costHighNano, '102261040')
  assert.equal(v.totals.totalTokens, 293429)
  assert.equal(v.totals.inputTokens, 83922)
  assert.equal(v.totals.cacheReadTokens, 205952)
  assert.equal(v.totals.outputTokens, 3555)
  assert.equal(v.turns.length, 1)
  assert.equal(v.turns[0].turn, 1)
  assert.deepEqual(v.turns[0].models, ['deepseek-official/deepseek-flash'])
  const later = T('2026-12-15T19:11:05+08:00')
  const next = apply(state, ev('assistant/message', {
    turn: 1, step: 2, message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } }, usage: usage(),
  }, later))
  assert.equal(next.calls.length, 2)
  assert.equal(view(next).turns.length, 1)
  assert.equal(view(next).turns[0].calls, 2)
  assert.equal(view(next).firstAt, time)
  assert.equal(view(next).lastAt, later)
})

test('a second sample for the same turn+step replaces rather than double-counts; retry marker makes it additive', () => {
  seq = 1
  const base = T('2026-12-15T22:00:00+08:00')
  let state = runTurn(PROJ.init(), usage({ inputTokens: 1000, cacheReadTokens: 0, outputTokens: 100 }), base)
  state = runTurn(state, usage({ inputTokens: 2000, cacheReadTokens: 0, outputTokens: 200 }), base + 10)
  let v = view(state)
  assert.equal(state.calls.length, 1)
  assert.equal(v.totals.calls, 1)
  assert.equal(v.totals.inputTokens, 2000)
  assert.equal(v.totals.outputTokens, 200)
  assert.equal(v.totals.costLowNano, '2800000') // 2000×1000 + 200×4000 nano
  parseState(state)

  // A retry marker closes the replacement slot: both attempts are billed.
  state = runTurn(PROJ.init(), usage({ inputTokens: 1000, cacheReadTokens: 0, outputTokens: 100 }), base)
  state = apply(state, ev('llm/retry-started', { turn: 1, step: 1 }, base + 1))
  state = runTurn(state, usage({ inputTokens: 2000, cacheReadTokens: 0, outputTokens: 200 }), base + 10)
  v = view(state)
  assert.equal(v.totals.calls, 2)
  assert.equal(v.totals.totalTokens, 3300)
  assert.equal(v.totals.costLowNano, String(1000 * 1000 + 100 * 4000 + 2000 * 1000 + 200 * 4000))
  parseState(state)

  // A retry marker for another step does nothing.
  const before = state
  assert.equal(apply(state, ev('llm/retry-started', { turn: 1, step: 9 }, base + 20)), before)
})

test('failed attempts with usage count, missing usage counts as unreported, malformed usage never becomes ¥0', () => {
  seq = 1
  let state = PROJ.init()
  state = apply(state, ev('step/start', { turn: 1, step: 1 }))
  state = apply(state, ev('request/header', { provider: 'deepseek-official', model: 'deepseek-flash' }))
  state = apply(state, ev('assistant/attempt', {
    turn: 1, step: 1, stream: [{ type: 'chunk', chunk: { type: 'usage', usage: usage({ inputTokens: 2000, cacheReadTokens: 0, outputTokens: 10 }) } }],
  }))
  state = apply(state, ev('assistant/attempt', { turn: 1, step: 2, stream: [{ type: 'error', message: 'transport reset' }] }))
  state = apply(state, ev('assistant/message', { turn: 1, step: 3, message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } }, usage: { ...usage(), totalTokens: 999999 } }))
  state = apply(state, ev('compaction/summary', { provider: 'deepseek-official', model: 'deepseek-flash', usage: usage({ inputTokens: 500, cacheReadTokens: 0, outputTokens: 50, cacheWriteTokens: 0 }) }))
  const v = view(state)
  assert.equal(v.totals.calls, 2)
  assert.equal(v.totals.unreported, 2)
  assert.equal(v.totals.costLowNano, String(2000 * 2000 + 10 * 8000 + 500 * 2000 + 50 * 8000))
  assert.equal(v.recent[0].kind, 'attempt')
  assert.equal(v.recent[1].kind, 'compaction')
  assert.equal(v.totals.compactionCalls, 1)
  parseState(state)
})

test('compaction is additive, uses active turn, survives a following replacement and can be session-level', () => {
  seq = 1
  let state = apply(PROJ.init(), ev('turn/start', { turn: 7 }))
  state = apply(state, ev('step/start', { turn: 7, step: 1 }))
  state = apply(state, ev('request/header', { provider: 'deepseek-official', model: 'deepseek-flash' }))
  state = runTurn(state, usage({ inputTokens: 1000, cacheReadTokens: 0, outputTokens: 100 }), T('2026-12-15T10:00:00+08:00'))
  state = apply(state, ev('compaction/summary', {
    provider: 'deepseek-official', model: 'deepseek-v4-pro', usage: usage({ inputTokens: 400, cacheReadTokens: 100, outputTokens: 50 }),
  }, T('2026-12-15T10:00:05+08:00')))
  assert.equal(state.calls.length, 2)
  assert.equal(state.calls[1].kind, 'compaction')
  assert.equal(state.calls[1].turn, 7)
  assert.equal(state.calls[1].step, null)
  // Same turn+step settlement still replaces only the original call, not compaction.
  state = runTurn(state, usage({ inputTokens: 1500, cacheReadTokens: 0, outputTokens: 150 }), T('2026-12-15T10:00:08+08:00'))
  let v = view(state)
  assert.equal(v.totals.calls, 2)
  assert.equal(v.recent.find(c => c.kind === 'compaction').costLowNano !== '0', true)
  assert.equal(v.totals.inputTokens, 1900)
  assert.equal(v.turns[0].turn, 7)
  assert.equal(v.turns[0].models.length, 2)
  parseState(state)

  state = apply(state, ev('turn/end', { turn: 7 }))
  state = apply(state, ev('compaction/summary', {
    provider: 'deepseek-official', model: 'deepseek-flash', usage: usage({ inputTokens: 100, cacheReadTokens: 0, outputTokens: 10 }),
  }, T('2026-12-15T10:10:00+08:00')))
  v = view(state)
  assert.equal(v.turns.find(row => row.turn === null).calls, 1)
  assert.equal(v.totals.calls, 3)
  parseState(state)
})

test('price intervals, unpriced calls and unreported receipts keep one honest coverage picture', () => {
  seq = 1
  let state = PROJ.init()
  const day = (iso) => T(iso)
  // Exact weekday peak, exact holiday off-peak, range bridge weekday, unpriced unknown route, unpriced cache-write.
  state = runTurn(state, usage({ inputTokens: 1000, cacheReadTokens: 1000, outputTokens: 100 }), day('2026-12-16T10:00:00+08:00'))
  state = apply(state, ev('assistant/message', {
    turn: 2, step: 1, message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } }, usage: usage({ inputTokens: 1000, cacheReadTokens: 1000, outputTokens: 100 }),
  }, day('2026-10-01T10:00:00+08:00')))
  state = apply(state, ev('assistant/message', {
    turn: 3, step: 1, message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } }, usage: usage({ inputTokens: 1000, cacheReadTokens: 1000, outputTokens: 100 }),
  }, day('2026-10-05T10:00:00+08:00')))
  state = apply(state, ev('assistant/message', {
    turn: 4, step: 1, message: { source: { provider: 'mystery-gateway', model: 'deepseek-flash' } }, usage: usage({ inputTokens: 5000, cacheReadTokens: 0, outputTokens: 500 }),
  }, day('2026-12-16T11:00:00+08:00')))
  state = apply(state, ev('assistant/message', {
    turn: 5, step: 1, message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } }, usage: usage({ inputTokens: 700, cacheReadTokens: 0, outputTokens: 70, cacheWriteTokens: 10 }),
  }, day('2026-12-16T11:05:00+08:00')))
  const v = view(state)
  assert.equal(v.totals.calls, 5)
  assert.equal(v.totals.exactCalls, 2)
  assert.equal(v.totals.rangeCalls, 1)
  assert.equal(v.totals.unpricedCalls, 2)
  assert.equal(v.totals.unpricedTokens, 5500 + 780)
  assert.equal(v.totals.pricedTokens, v.totals.totalTokens - 6280)
  assert.equal(bi(v.totals.costLowNano) < bi(v.totals.costHighNano), true)
  assert.equal(bi(v.totals.costLowNano), bi(v.recent.filter(c => c.pricing !== 'unpriced').reduce((sum, c) => sum + BigInt(c.costLowNano), 0n)))
  assert.equal(bi(v.totals.costHighNano), bi(v.recent.filter(c => c.pricing !== 'unpriced').reduce((sum, c) => sum + BigInt(c.costHighNano), 0n)))
  for (const c of v.recent.filter(x => x.pricing === 'unpriced')) {
    assert.equal(c.costLowNano, '0'); assert.equal(c.costHighNano, '0'); assert.equal(c.tier, null)
  }
  const sumTurns = v.turns.reduce((sum, turn) => sum + BigInt(turn.costLowNano), 0n)
  assert.equal(sumTurns, BigInt(v.totals.costLowNano))
  parseState(state)
})

test('every aggregate equals an independent recomputation from the ledger (deterministic property sweep)', () => {
  seq = 1
  let state = PROJ.init()
  let s = 0x61c88647
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s }
  const models = ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-v4-flash-vision-exp']
  const routes = ['deepseek-official', 'deepseek', 'deepseek-account', 'unknown']
  const times = ['2026-12-16T10:00:00+08:00', '2026-12-16T22:00:00+08:00', '2026-10-05T10:00:00+08:00', '2026-10-01T10:00:00+08:00', '2026-09-01T10:00:00+08:00', '2028-03-01T10:00:00+08:00']
  for (let turn = 1; turn <= 24; turn++) {
    for (let step = 1; step <= 3; step++) {
      const u = {
        inputTokens: rnd() % 200000,
        cacheReadTokens: rnd() % 200000,
        outputTokens: rnd() % 8000,
        cacheWriteTokens: rnd() % 5 === 0 ? rnd() % 4 : 0,
      }
      u.totalTokens = u.inputTokens + u.cacheReadTokens + u.outputTokens + u.cacheWriteTokens
      const at = times[rnd() % times.length]
      state = apply(state, ev('assistant/message', {
        turn, step,
        message: { source: { provider: routes[rnd() % routes.length], model: models[rnd() % models.length] } },
        usage: u,
      }, T(at)))
    }
  }
  const v = view(state)
  const sums = {
    inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 0,
    exactCalls: 0, rangeCalls: 0, unpricedCalls: 0,
  }
  let low = 0n, high = 0n, savedLow = 0n, savedHigh = 0n, inLow = 0n, inHigh = 0n, cacheLow = 0n, cacheHigh = 0n, outLow = 0n, outHigh = 0n
  for (const c of state.calls) {
    for (const key of ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'totalTokens']) sums[key] += c[key]
    if (c.pricing === 'exact') sums.exactCalls++
    else if (c.pricing === 'range') sums.rangeCalls++
    else sums.unpricedCalls++
    if (c.pricing !== 'unpriced') {
      low += BigInt(c.costLowNano); high += BigInt(c.costHighNano)
      savedLow += BigInt(c.savedLowNano); savedHigh += BigInt(c.savedHighNano)
      inLow += BigInt(c.inputLowNano); inHigh += BigInt(c.inputHighNano)
      cacheLow += BigInt(c.cacheLowNano); cacheHigh += BigInt(c.cacheHighNano)
      outLow += BigInt(c.outputLowNano); outHigh += BigInt(c.outputHighNano)
      assert.equal(BigInt(c.costLowNano), BigInt(c.inputLowNano) + BigInt(c.cacheLowNano) + BigInt(c.outputLowNano))
      assert.equal(BigInt(c.costHighNano), BigInt(c.inputHighNano) + BigInt(c.cacheHighNano) + BigInt(c.outputHighNano))
      if (c.pricing === 'exact') assert.equal(BigInt(c.costLowNano), BigInt(c.costHighNano))
    }
  }
  for (const key of Object.keys(sums)) assert.equal(v.totals[key], sums[key], key)
  assert.equal(v.totals.calls, 72)
  assert.equal(v.totals.pricedCalls, sums.exactCalls + sums.rangeCalls)
  assert.equal(v.totals.unpricedTokens, state.calls.filter(c => c.pricing === 'unpriced').reduce((n, c) => n + c.totalTokens, 0))
  assert.equal(v.totals.costLowNano, low.toString()); assert.equal(v.totals.costHighNano, high.toString())
  assert.equal(v.totals.savedLowNano, savedLow.toString()); assert.equal(v.totals.savedHighNano, savedHigh.toString())
  assert.equal(v.totals.inputLowNano, inLow.toString()); assert.equal(v.totals.inputHighNano, inHigh.toString())
  assert.equal(v.totals.cacheLowNano, cacheLow.toString()); assert.equal(v.totals.cacheHighNano, cacheHigh.toString())
  assert.equal(v.totals.outputLowNano, outLow.toString()); assert.equal(v.totals.outputHighNano, outHigh.toString())
  const turnsLow = v.turns.reduce((n, t) => n + BigInt(t.costLowNano), 0n)
  assert.equal(turnsLow, low)
  parseState(JSON.parse(JSON.stringify(state)))
})

test('checkpoint parser refuses corruption and accepts a valid serialized state', () => {
  seq = 1
  let state = runTurn(PROJ.init(), usage(), T('2026-12-15T10:00:00+08:00'))
  const copy = JSON.parse(JSON.stringify(state))
  assert.deepEqual(parseState(copy), copy)
  const breakIt = (fn) => { const x = JSON.parse(JSON.stringify(state)); fn(x); assert.throws(() => parseState(x), /YuanPulse state/) }
  for (const bad of [null, {}, { calls: 'no' }, { ...copy, unreported: -1 }, { ...copy, slot: { index: 0, id: 999, turn: 1, step: 1 } }]) {
    assert.throws(() => parseState(bad), /YuanPulse state/)
  }
  breakIt(x => { x.calls[0].costLowNano = '1.5' })
  breakIt(x => { x.calls[0].costHighNano = '1' })
  breakIt(x => { x.calls[0].totalTokens += 1 })
  breakIt(x => { x.calls[0].tier = 'range' })
  breakIt(x => { x.calls[0].pricing = 'unpriced' })
  breakIt(x => { x.calls[0].seq = -1 })
  breakIt(x => { x.unreported = 1.5 })
})

test('persisted state has no BigInt, undefined or functions and is JSON-roundtrip exact', () => {
  seq = 1
  let state = PROJ.init()
  state = apply(state, ev('turn/start', { turn: 1 }))
  state = runTurn(state, usage(), T('2026-12-15T10:00:00+08:00'))
  const wire = JSON.stringify(state)
  assert.equal(typeof wire, 'string')
  assert.equal(wire.includes('"BigInt"'), false)
  assert.deepEqual(JSON.parse(wire), state)
  assert.doesNotThrow(() => JSON.stringify(view(state)))
  assert.equal(Object.values(view(state).totals).some(v => typeof v === 'bigint'), false)
})

test('missing usage receipts are classified, counted once and never turned into zero-cost calls', () => {
  seq = 1
  let state = PROJ.init()
  state = apply(state, ev('assistant/message', {
    turn: 1, step: 1, interrupted: true, message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
  }))
  state = apply(state, ev('assistant/message', {
    turn: 2, step: 1, message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
  }))
  state = apply(state, ev('assistant/attempt', { turn: 3, step: 1, stream: [{ type: 'error', message: 'reset' }] }))
  state = apply(state, ev('assistant/message', {
    turn: 4, step: 1, usage: { inputTokens: -1, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 },
  }))
  state = apply(state, ev('assistant/attempt', { turn: 5, step: 1, stream: [] }))
  state = apply(state, ev('session/title-llm-request', { route: { provider: 'deepseek-official', model: 'deepseek-flash' } }))
  state = apply(state, ev('session/title-llm-request', { route: { provider: 'deepseek-official', model: 'deepseek-flash' } }))
  state = apply(state, ev('web/deepseek-search-llm-request', { endpoint: 'chat/completions' }))
  state = apply(state, ev('future/llm-request', {}))
  state = apply(state, ev('session/title', { title: 'fixture', source: { kind: 'provider' } }))
  const v = view(state)
  assert.deepEqual(v.gaps, {
    interrupted: 1, messages: 1, attempts: 2, invalid: 1, title: 2, webSearch: 1, other: 1, total: 9,
  })
  assert.equal(v.totals.unreported, 9)
  assert.equal(v.totals.calls, 0)
  assert.equal(v.totals.costLowNano, '0')
  assert.deepEqual(v.turns, [])
  assert.doesNotThrow(() => parseState(JSON.parse(JSON.stringify(state))))

  // Gap counters survive unrelated events and more receipts; the sum is a schema invariant.
  state = runTurn(state, usage(), T('2026-12-15T22:00:00+08:00'))
  assert.equal(view(state).gaps.total, 9)
  const corrupted = JSON.parse(JSON.stringify(state))
  corrupted.missing.title += 1
  assert.throws(() => parseState(corrupted), /do not add up/)
  corrupted.missing.title -= 1
  corrupted.missing.webSearch = -1
  assert.throws(() => parseState(corrupted), /malformed missing\.webSearch/)
})
