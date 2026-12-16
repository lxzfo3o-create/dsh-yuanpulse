/**
 * YuanPulse — the host-side accounting brain.
 *
 * A pure fold over the durable session event log. It never calls a model,
 * reads a clock, performs I/O, or trusts any total sent by the browser. Each
 * provider-reported settlement is stored once with integer nano-CNY amounts;
 * every aggregate is derived from that single ledger.
 *
 * Accounting rules:
 *  • assistant/message and assistant/attempt settlements both count when they
 *    carry valid usage; llm/retry-started closes a replacement slot so a
 *    retry is additive; without that marker a second sample for the same
 *    turn + step replaces the first, matching the runtime's retry semantics;
 *  • compaction/summary is an additional billed model call, never a replacement;
 *  • missing/malformed call usage increments unreported and never becomes ¥0;
 *  • unknown routes, cache writes with no verified rate, and calls before the
 *    verified price-book date stay in the ledger as explicitly unpriced.
 */

import {
  getPriceBook,
  isCount,
  normalizeUsage,
  priceCall,
  usageOf,
} from './pricing.js'

export const PROJECTION_KEY = 'yuanPulse'
export const PROJECTION_VERSION = 2
const MAX_RECENT = 160

const MISSING_ZERO = Object.freeze({
  interrupted: 0,
  messages: 0,
  attempts: 0,
  invalid: 0,
  title: 0,
  webSearch: 0,
  other: 0,
})

const EMPTY_STATE = Object.freeze({
  calls: Object.freeze([]),
  slot: null,
  step: null,
  route: null,
  activeTurn: null,
  unreported: 0,
  missing: MISSING_ZERO,
})

const TEXT_MONEY = /^(0|[1-9][0-9]*)$/

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function optionalCount(value) {
  return value === null || isCount(value)
}

function sameStep(a, b) {
  return a !== null && b !== null && a.turn === b.turn && a.step === b.step
}

function text(value) {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function routeFrom(provider, model) {
  const p = text(provider)
  const m = text(model)
  return p !== null && m !== null ? { provider: p, model: m } : null
}

/** Route embedded in a settled assistant message, if present. */
function messageRoute(event) {
  const source = event.type === 'assistant/message' ? event.data?.message?.source : undefined
  const direct = routeFrom(source?.provider, source?.model)
  if (direct !== null) return direct
  return routeFrom(event.data?.provider, event.data?.model)
}

/** Route embedded in a request/header across known runtime schema revisions. */
function headerRoute(event) {
  const d = event.data
  if (!isObject(d)) return null
  return routeFrom(d.provider, d.model)
    ?? routeFrom(d.header?.config?.provider, d.header?.config?.model)
    ?? routeFrom(d.config?.provider, d.config?.model)
}

function eventRoute(event, state, turn, step) {
  if (event.type === 'assistant/message') {
    const direct = messageRoute(event)
    if (direct !== null) return direct
  }
  if (event.type === 'compaction/summary') {
    const direct = routeFrom(event.data?.provider, event.data?.model)
    if (direct !== null) return direct
  }
  const route = state.route
  if (route !== null && turn !== null && step !== null
    && route.turn === turn && route.step === step) {
    return { provider: route.provider, model: route.model }
  }
  return null
}

/** Refuse malformed checkpoints rather than guessing at their contents. */
export function parseState(value) {
  const fail = (why) => { throw new Error(`YuanPulse state: ${why}`) }
  if (!isObject(value)) fail('expected an object')
  if (!Array.isArray(value.calls)) fail('expected a calls array')
  for (const call of value.calls) {
    if (!isObject(call)) fail('malformed call')
    if (!isCount(call.seq) || !optionalCount(call.at)) fail('malformed call time')
    if (call.kind !== 'message' && call.kind !== 'attempt' && call.kind !== 'compaction') fail('malformed kind')
    if (!optionalCount(call.turn) || !optionalCount(call.step)) fail('malformed turn/step')
    if (typeof call.provider !== 'string' || typeof call.model !== 'string') fail('malformed route')
    for (const key of ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'totalTokens', 'reasoningTokens']) {
      if (!isCount(call[key])) fail(`malformed ${key}`)
    }
    if (call.inputTokens + call.cacheReadTokens + call.cacheWriteTokens + call.outputTokens !== call.totalTokens) {
      fail('token buckets do not add up')
    }
    if (call.reasoningTokens > call.outputTokens) fail('reasoning exceeds output')
    if (call.pricing !== 'exact' && call.pricing !== 'range' && call.pricing !== 'unpriced') fail('malformed pricing status')
    if (![null, 'peak', 'offpeak', 'range'].includes(call.tier)) fail('malformed tier')
    if (call.issue !== null && typeof call.issue !== 'string') fail('malformed issue')
    for (const key of [
      'costLowNano', 'costHighNano', 'savedLowNano', 'savedHighNano',
      'inputLowNano', 'inputHighNano', 'cacheLowNano', 'cacheHighNano', 'outputLowNano', 'outputHighNano',
    ]) {
      if (typeof call[key] !== 'string' || !TEXT_MONEY.test(call[key])) fail(`malformed ${key}`)
    }
    if (BigInt(call.costLowNano) > BigInt(call.costHighNano)) fail('reversed cost interval')
    if (BigInt(call.costLowNano) !== BigInt(call.inputLowNano) + BigInt(call.cacheLowNano) + BigInt(call.outputLowNano)) {
      fail('low cost does not equal its parts')
    }
    if (BigInt(call.costHighNano) !== BigInt(call.inputHighNano) + BigInt(call.cacheHighNano) + BigInt(call.outputHighNano)) {
      fail('high cost does not equal its parts')
    }
    if (call.pricing === 'unpriced') {
      if (call.tier !== null || typeof call.issue !== 'string' || call.issue.length === 0) fail('unpriced call lacks a reason')
      for (const key of [
        'costLowNano', 'costHighNano', 'savedLowNano', 'savedHighNano',
        'inputLowNano', 'inputHighNano', 'cacheLowNano', 'cacheHighNano', 'outputLowNano', 'outputHighNano',
      ]) {
        if (call[key] !== '0') fail('unpriced call carries money')
      }
    } else {
      if (call.issue !== null) fail('priced call carries an issue')
      if (call.pricing === 'exact') {
        if (call.tier !== 'peak' && call.tier !== 'offpeak') fail('exact call lacks its tier')
        if (call.costLowNano !== call.costHighNano) fail('exact call carries a cost interval')
        if (call.inputLowNano !== call.inputHighNano || call.cacheLowNano !== call.cacheHighNano || call.outputLowNano !== call.outputHighNano) {
          fail('exact call carries a part interval')
        }
      } else {
        if (call.tier !== 'range') fail('uncertain call is not marked as a range')
      }
    }
  }
  if (value.slot !== null) {
    const slot = value.slot
    if (!isObject(slot) || !isCount(slot.index) || !isCount(slot.id) || !isCount(slot.turn) || !isCount(slot.step)) fail('malformed replacement slot')
    const call = value.calls[slot.index]
    if (call === undefined || call.seq !== slot.id || call.turn !== slot.turn || call.step !== slot.step) fail('slot does not point at its call')
  }
  if (value.step !== null) {
    if (!isObject(value.step) || !isCount(value.step.turn) || !isCount(value.step.step)) fail('malformed step cursor')
  }
  if (value.route !== null) {
    const route = value.route
    if (!isObject(route) || !optionalCount(route.turn) || !optionalCount(route.step)
      || typeof route.provider !== 'string' || route.provider.length === 0
      || typeof route.model !== 'string' || route.model.length === 0) fail('malformed route cursor')
  }
  if (!optionalCount(value.activeTurn)) fail('malformed active turn')
  if (!isCount(value.unreported)) fail('malformed unreported counter')
  if (!isObject(value.missing)) fail('malformed missing-receipt counters')
  let missingTotal = 0
  for (const key of Object.keys(MISSING_ZERO)) {
    if (!isCount(value.missing[key])) fail(`malformed missing.${key}`)
    missingTotal += value.missing[key]
  }
  if (missingTotal !== value.unreported) fail('missing-receipt counters do not add up')
  return value
}

const stateSchema = { parse: parseState }

function emptyState() {
  return { ...EMPTY_STATE }
}

function callAt(event, kind, tokens, route, turn, step) {
  const provider = route?.provider ?? ''
  const model = route?.model ?? ''
  const at = isCount(event.time) ? event.time : null
  const price = priceCall(provider, model, tokens, at)
  return {
    seq: event.seq,
    at,
    kind,
    turn,
    step,
    provider,
    model,
    inputTokens: tokens.inputTokens,
    cacheReadTokens: tokens.cacheReadTokens,
    cacheWriteTokens: tokens.cacheWriteTokens,
    outputTokens: tokens.outputTokens,
    reasoningTokens: tokens.reasoningTokens,
    totalTokens: tokens.totalTokens,
    pricing: price.status,
    tier: price.tier,
    issue: price.issue,
    costLowNano: price.costLowNano,
    costHighNano: price.costHighNano,
    savedLowNano: price.savedLowNano,
    savedHighNano: price.savedHighNano,
    inputLowNano: price.inputLowNano,
    inputHighNano: price.inputHighNano,
    cacheLowNano: price.cacheLowNano,
    cacheHighNano: price.cacheHighNano,
    outputLowNano: price.outputLowNano,
    outputHighNano: price.outputHighNano,
  }
}

function applyEvent(state, event) {
  if (!isObject(event) || typeof event.type !== 'string') return state
  const d = isObject(event.data) ? event.data : {}

  switch (event.type) {
    case 'session/title-llm-request':
    case 'web/deepseek-search-llm-request': {
      const key = event.type === 'session/title-llm-request' ? 'title' : 'webSearch'
      return {
        ...state,
        missing: { ...state.missing, [key]: state.missing[key] + 1 },
        unreported: state.unreported + 1,
      }
    }
    case 'turn/start': {
      if (!isCount(d.turn) || state.activeTurn === d.turn) return state
      return { ...state, activeTurn: d.turn }
    }
    case 'turn/end': {
      if (isCount(d.turn) && state.activeTurn !== null && d.turn !== state.activeTurn) return state
      if (state.activeTurn === null && state.slot === null) return state
      return { ...state, activeTurn: null, slot: null }
    }
    case 'step/start': {
      if (!isCount(d.turn) || !isCount(d.step)) return state
      const step = { turn: d.turn, step: d.step }
      if (sameStep(state.step, step)) return state
      return { ...state, step }
    }
    case 'request/header': {
      const route = headerRoute(event)
      if (route === null) return state
      const turn = isCount(d.turn) ? d.turn : state.step?.turn ?? null
      const step = isCount(d.step) ? d.step : state.step?.step ?? null
      const next = { turn, step, provider: route.provider, model: route.model }
      const old = state.route
      if (old !== null && old.turn === turn && old.step === step
        && old.provider === route.provider && old.model === route.model) return state
      return { ...state, route: next }
    }
    case 'llm/retry-started': {
      if (!state.slot || !isCount(d.turn) || !isCount(d.step)) return state
      if (state.slot.turn !== d.turn || state.slot.step !== d.step) return state
      return { ...state, slot: null }
    }
    case 'assistant/message':
    case 'assistant/attempt':
    case 'compaction/summary': {
      const raw = usageOf(event)
      const tokens = normalizeUsage(raw)
      if (tokens === null || !isCount(event.seq)) {
        let key = 'invalid'
        if (event.type === 'assistant/message') {
          key = raw === undefined || raw === null ? (d.interrupted === true ? 'interrupted' : 'messages') : 'invalid'
        } else if (event.type === 'assistant/attempt') {
          key = raw === undefined || raw === null ? 'attempts' : 'invalid'
        }
        return {
          ...state,
          missing: { ...state.missing, [key]: state.missing[key] + 1 },
          unreported: state.unreported + 1,
        }
      }
      const kind = event.type === 'assistant/message'
        ? 'message'
        : event.type === 'assistant/attempt' ? 'attempt' : 'compaction'
      let turn = isCount(d.turn) ? d.turn : null
      let step = isCount(d.step) ? d.step : null
      if (kind === 'compaction') {
        turn = state.activeTurn
        step = null
      }
      const route = eventRoute(event, state, turn, step)
      const call = callAt(event, kind, tokens, route, turn, step)

      if (kind !== 'compaction') {
        const slot = state.slot
        if (slot !== null && slot.turn === turn && slot.step === step) {
          const calls = state.calls.slice()
          calls.splice(slot.index, 1)
          calls.push(call)
          return {
            ...state,
            calls,
            slot: { index: calls.length - 1, id: call.seq, turn, step },
          }
        }
      }
      const calls = [...state.calls, call]
      return {
        ...state,
        calls,
        slot: kind === 'compaction' || turn === null || step === null
          ? state.slot
          : { index: calls.length - 1, id: call.seq, turn, step },
      }
    }
    default:
      if (event.type.endsWith('/llm-request')) {
        return {
          ...state,
          missing: { ...state.missing, other: state.missing.other + 1 },
          unreported: state.unreported + 1,
        }
      }
      return state
  }
}

/* -------------------------------------------------------------------------- */
/* View: all aggregates are derived from `state.calls` in one pass.            */
/* -------------------------------------------------------------------------- */

const AGG_ZERO = Object.freeze({
  calls: 0,
  exactCalls: 0,
  rangeCalls: 0,
  unpricedCalls: 0,
  compactionCalls: 0,
  inputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  totalTokens: 0,
  unpricedTokens: 0,
  costLow: 0n,
  costHigh: 0n,
  savedLow: 0n,
  savedHigh: 0n,
  inputLow: 0n,
  inputHigh: 0n,
  cacheLow: 0n,
  cacheHigh: 0n,
  outputLow: 0n,
  outputHigh: 0n,
})

function accumulate(agg, call) {
  agg.calls += 1
  agg.inputTokens += call.inputTokens
  agg.cacheReadTokens += call.cacheReadTokens
  agg.cacheWriteTokens += call.cacheWriteTokens
  agg.outputTokens += call.outputTokens
  agg.reasoningTokens += call.reasoningTokens
  agg.totalTokens += call.totalTokens
  if (call.kind === 'compaction') agg.compactionCalls += 1
  if (call.pricing === 'exact') agg.exactCalls += 1
  else if (call.pricing === 'range') agg.rangeCalls += 1
  else {
    agg.unpricedCalls += 1
    agg.unpricedTokens += call.totalTokens
    return
  }
  agg.costLow += BigInt(call.costLowNano)
  agg.costHigh += BigInt(call.costHighNano)
  agg.savedLow += BigInt(call.savedLowNano)
  agg.savedHigh += BigInt(call.savedHighNano)
  agg.inputLow += BigInt(call.inputLowNano)
  agg.inputHigh += BigInt(call.inputHighNano)
  agg.cacheLow += BigInt(call.cacheLowNano)
  agg.cacheHigh += BigInt(call.cacheHighNano)
  agg.outputLow += BigInt(call.outputLowNano)
  agg.outputHigh += BigInt(call.outputHighNano)
}

function finishAgg(agg) {
  return {
    calls: agg.calls,
    pricedCalls: agg.exactCalls + agg.rangeCalls,
    exactCalls: agg.exactCalls,
    rangeCalls: agg.rangeCalls,
    unpricedCalls: agg.unpricedCalls,
    compactionCalls: agg.compactionCalls,
    inputTokens: agg.inputTokens,
    cacheReadTokens: agg.cacheReadTokens,
    cacheWriteTokens: agg.cacheWriteTokens,
    outputTokens: agg.outputTokens,
    reasoningTokens: agg.reasoningTokens,
    totalTokens: agg.totalTokens,
    unpricedTokens: agg.unpricedTokens,
    pricedTokens: agg.totalTokens - agg.unpricedTokens,
    costLowNano: agg.costLow.toString(),
    costHighNano: agg.costHigh.toString(),
    savedLowNano: agg.savedLow.toString(),
    savedHighNano: agg.savedHigh.toString(),
    inputLowNano: agg.inputLow.toString(),
    inputHighNano: agg.inputHigh.toString(),
    cacheLowNano: agg.cacheLow.toString(),
    cacheHighNano: agg.cacheHigh.toString(),
    outputLowNano: agg.outputLow.toString(),
    outputHighNano: agg.outputHigh.toString(),
  }
}

function modelLabel(call) {
  if (call.provider === '' && call.model === '') return 'unknown'
  if (call.provider === '') return call.model
  if (call.model === '') return call.provider
  return `${call.provider}/${call.model}`
}

function buildView(state) {
  const totals = { ...AGG_ZERO }
  const turns = new Map()
  let firstAt = null
  let lastAt = null

  for (const call of state.calls) {
    accumulate(totals, call)
    if (call.at !== null) {
      if (firstAt === null || call.at < firstAt) firstAt = call.at
      if (lastAt === null || call.at > lastAt) lastAt = call.at
    }
    const key = call.turn === null ? 'session' : call.turn
    let entry = turns.get(key)
    if (entry === undefined) {
      entry = { turn: call.turn, agg: { ...AGG_ZERO }, models: new Set(), firstAt: null, lastAt: null }
      turns.set(key, entry)
    }
    accumulate(entry.agg, call)
    entry.models.add(modelLabel(call))
    if (call.at !== null) {
      if (entry.firstAt === null || call.at < entry.firstAt) entry.firstAt = call.at
      if (entry.lastAt === null || call.at > entry.lastAt) entry.lastAt = call.at
    }
  }

  const orderedTurns = [...turns.values()].map(entry => ({
    turn: entry.turn,
    models: [...entry.models].sort(),
    firstAt: entry.firstAt,
    lastAt: entry.lastAt,
    ...finishAgg(entry.agg),
  })).sort((a, b) => {
    if (a.turn === null && b.turn === null) return 0
    if (a.turn === null) return 1
    if (b.turn === null) return -1
    return b.turn - a.turn
  })

  return {
    totals: { ...finishAgg(totals), unreported: state.unreported },
    gaps: { ...state.missing, total: state.unreported },
    turns: orderedTurns,
    recent: state.calls.slice(-MAX_RECENT).map(call => ({ ...call })),
    firstAt,
    lastAt,
    price: getPriceBook(),
  }
}

export const yuanPulseProjection = {
  key: PROJECTION_KEY,
  stateVersion: PROJECTION_VERSION,
  stateSchema,
  init: emptyState,
  apply: applyEvent,
  wire: {
    viewSchema: { parse: value => value },
    summary: false,
    view: buildView,
  },
}

export default yuanPulseProjection
