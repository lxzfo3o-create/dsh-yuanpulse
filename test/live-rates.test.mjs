import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  DEFAULT_POLL_MS,
  OFFICIAL_PRICING_URL,
  RATE_ROUTE_PATH,
  parseOfficialPricing,
  parseOfficialUnitPrice,
  createRateSync,
} from '../src/rate-sync.js'
import {
  PRICE_BOOK,
  getPriceBook,
  getPriceTimeline,
  installPriceTimeline,
  priceCall,
} from '../src/pricing.js'

const fixture = await readFile(new URL('./fixtures/deepseek-pricing-zh-2026-12-15.md', import.meta.url), 'utf8')
const T0 = Date.parse('2026-12-15T00:00:00+08:00')
const NOW1 = Date.parse('2026-12-16T00:00:00+08:00')
const temps = []

afterEach(async () => {
  installPriceTimeline([PRICE_BOOK])
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function tempFile() {
  const dir = await mkdtemp(join(tmpdir(), 'yuanpulse-rate-'))
  temps.push(dir)
  return join(dir, 'nested', 'rates.json')
}

function markdownResponse(markdown, etag = 'v1') {
  return new Response(markdown, {
    status: 200,
    headers: { 'content-type': 'text/markdown; charset=utf-8', etag },
  })
}

/** Mutate only the Flash off-peak input cell in the real captured table. */
function withFlashInputPrice(markdown, cell) {
  let hits = 0
  const changed = markdown.split('\n').map(line => {
    if (!line.includes('缓存未命中') || !line.includes('空闲时段') || !line.includes('| 1元')) return line
    hits += 1
    return line.replace('| 1元', '| ' + cell)
  }).join('\n')
  assert.equal(hits, 1)
  assert.notEqual(changed, markdown)
  return changed
}

function usage(input = 1000) {
  return { inputTokens: input, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: input }
}

/* ------------------------------ official parser ------------------------------ */

test('real captured official page parses to exact nano-CNY rates for all four model names', () => {
  const models = parseOfficialPricing(fixture)
  assert.deepEqual(Object.keys(models).sort(), [
    'deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp', 'deepseek-v4-pro',
  ])
  assert.deepEqual(models['deepseek-flash'].offpeak, { cache: '20', input: '1000', output: '4000' })
  assert.deepEqual(models['deepseek-flash'].peak, { cache: '40', input: '2000', output: '8000' })
  assert.deepEqual(models['deepseek-v4-pro'].offpeak, { cache: '150', input: '4500', output: '13500' })
  assert.deepEqual(models['deepseek-v4-pro'].peak, { cache: '300', input: '9000', output: '27000' })
  // The legacy aliases are copied only because the page footnote still says so.
  for (const alias of ['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp']) {
    assert.deepEqual(models[alias], models['deepseek-flash'])
  }
  assert.equal(parseOfficialUnitPrice('0.02元'), '20')
  assert.equal(parseOfficialUnitPrice('**1元**'), '1000')
  assert.equal(parseOfficialUnitPrice('13.5元'), '13500')
  assert.equal(parseOfficialUnitPrice('0.000元'), '0')
  assert.equal(parseOfficialUnitPrice('0.001元'), '1')
})

test('official parser rejects foreign currency, non-integer nano rates, missing or ambiguous cells', () => {
  assert.throws(() => parseOfficialPricing(''), /empty-document/)
  assert.throws(() => parseOfficialPricing(fixture.replaceAll('元', '美元')), /unsupported-currency-or-price/)
  assert.throws(() => parseOfficialUnitPrice('0.0001元'), /price-precision/)
  assert.throws(() => parseOfficialUnitPrice('$0.02'), /unsupported-currency-or-price/)
  assert.throws(() => parseOfficialPricing(fixture.replace('空闲时段', '未知时段')), /unknown-price-tier/)
  assert.throws(() => parseOfficialPricing(fixture.replace('缓存命中', '未知类别')), /unknown-price-category/)
  assert.throws(() => parseOfficialPricing(fixture.replace('百万tokens输出', '其他项目')), /unknown-price-category/)
  assert.throws(() => parseOfficialPricing(fixture.replace('| 0.02元', '')), /price-row-width|missing-price-cell/)
  const duplicateModelHeader = fixture.split('\n').map(line => (
    line.startsWith('| 模型 ') && line.includes('deepseek-v4-pro')
      ? line.replace('deepseek-v4-pro', 'deepseek-flash')
      : line
  )).join('\n')
  assert.throws(() => parseOfficialPricing(duplicateModelHeader), /duplicate-model-column|duplicate-price-cell/)
  assert.throws(() => parseOfficialPricing(fixture + '\n' + fixture.slice(fixture.indexOf('| 模型'), fixture.indexOf('| 模型版本'))), /ambiguous-model-table/)
  const withoutAliasNote = fixture.split('\n').filter(line => !line.includes('旧模型名')).join('\n')
  assert.equal(Object.keys(parseOfficialPricing(withoutAliasNote)).length, 2)
})

/* --------------------------- synchronization lifecycle --------------------------- */

test('sync fetches only the public page, validates the unchanged baseline, persists the check and serves status', async () => {
  installPriceTimeline([PRICE_BOOK])
  const filePath = await tempFile()
  let calls = 0
  let seenOptions = null
  let clock = NOW1
  const sync = createRateSync({
    filePath, now: () => clock, pollMs: 60_000, minRefreshGapMs: 0,
    fetchImpl: async (url, options) => {
      calls += 1
      seenOptions = { url, options }
      return markdownResponse(fixture, 'v1')
    },
  })
  await sync.init()
  assert.equal(getPriceBook().version, PRICE_BOOK.version)
  assert.equal(sync.status().state, 'pending')
  const before = await sync.handleRequest(new Request('http://dsh.local' + RATE_ROUTE_PATH))
  assert.equal(before.status, 200)
  assert.equal((await before.json()).revision, PRICE_BOOK.version)
  assert.equal(calls, 0)

  const status = await sync.sync({ force: false })
  assert.equal(calls, 1)
  assert.equal(seenOptions.url, OFFICIAL_PRICING_URL)
  assert.equal(seenOptions.options.method, 'GET')
  assert.equal(seenOptions.options.credentials, 'omit')
  assert.equal(seenOptions.options.cache, 'no-store')
  assert.equal(seenOptions.options.redirect, 'error')
  assert.equal(seenOptions.options.referrerPolicy, 'no-referrer')
  assert.equal(seenOptions.options.body, undefined)
  const sent = Object.keys(seenOptions.options.headers).map(key => key.toLowerCase())
  assert.equal(sent.some(key => key === 'authorization' || key === 'cookie'), false)
  assert.match(seenOptions.options.headers['user-agent'], /yuanpulse-rate-sync/)
  assert.equal(seenOptions.options.headers['if-none-match'], undefined)

  assert.equal(status.state, 'live')
  assert.equal(status.error, null)
  assert.equal(status.storageError, null)
  assert.equal(status.checkedAt, NOW1)
  // The bundled book and the live page agree, so no redundant snapshot is appended.
  assert.equal(status.changedAt, null)
  assert.equal(status.timelineCount, 1)
  assert.equal(status.timeline.length, 1)
  assert.equal(status.catalog.version, status.revision)
  assert.equal(status.revision, PRICE_BOOK.version)
  assert.equal(status.catalog.verifiedOn, '2026-12-15')
  assert.equal(status.catalog.models['deepseek-flash'].offpeak.input, '1000')
  assert.equal(status.catalog.models['deepseek-flash'].peak.output, '8000')
  assert.deepEqual(status.catalog.providers, PRICE_BOOK.providers)
  assert.equal(getPriceTimeline().length, 1)
  assert.equal(getPriceBook().version, status.revision)

  const persisted = JSON.parse(await readFile(filePath, 'utf8'))
  assert.equal(persisted.schema, 1)
  assert.deepEqual(persisted, {
    schema: 1,
    snapshots: [],
    etag: 'v1',
    lastModified: null,
    lastSuccessAt: NOW1,
    lastChangedAt: null,
  })

  const response = await sync.handleRequest(new Request('http://dsh.local' + RATE_ROUTE_PATH))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'no-store, max-age=0')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(await response.json(), status)

  const head = await sync.handleRequest(new Request('http://dsh.local' + RATE_ROUTE_PATH, { method: 'HEAD' }))
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
  assert.equal(head.headers.get('content-type'), 'application/json; charset=utf-8')
  const post = await sync.handleRequest(new Request('http://dsh.local' + RATE_ROUTE_PATH, { method: 'POST' }))
  assert.equal(post.status, 405)
  assert.equal(post.headers.get('allow'), 'GET, HEAD')
  assert.deepEqual(await post.json(), { error: 'method-not-allowed' })
  const wrong = await sync.handleRequest(new Request('http://dsh.local/yuanpulse/other'))
  assert.equal(wrong.status, 404)
  assert.deepEqual(await wrong.json(), { error: 'not-found' })
})

test('unchanged ETag revalidates with 304; an official change appends a snapshot and never re-prices old calls', async () => {
  installPriceTimeline([PRICE_BOOK])
  const filePath = await tempFile()
  let clock = NOW1
  let markdown = fixture
  let etag = 'v1'
  let calls = 0
  const requestHeaders = []
  const sync = createRateSync({
    filePath, now: () => clock, pollMs: 60_000, minRefreshGapMs: 0,
    fetchImpl: async (_url, options) => {
      calls += 1
      requestHeaders.push(options.headers)
      if (options.headers['if-none-match'] === etag) return new Response(null, { status: 304, headers: { etag } })
      return markdownResponse(markdown, etag)
    },
  })
  await sync.init()
  let status = await sync.sync()
  const firstVersion = PRICE_BOOK.version
  assert.equal(status.revision, firstVersion)
  assert.equal(status.changedAt, null)
  assert.equal(status.timelineCount, 1)
  const oldCallAt = NOW1 + 60_000
  // 1 CNY / million tokens × 1,000 tokens = 1,000,000 nano-CNY = ¥0.001.
  assert.equal(priceCall('deepseek-official', 'deepseek-flash', usage(1000), oldCallAt).costLowNano, '1000000')

  clock += 60_000
  status = await sync.sync({ force: true })
  assert.equal(calls, 2)
  assert.equal(requestHeaders[1]['if-none-match'], 'v1')
  assert.equal(status.state, 'live')
  assert.equal(status.revision, firstVersion)
  assert.equal(status.changedAt, null)
  assert.equal(status.checkedAt, clock)
  assert.equal(status.timelineCount, 1)

  markdown = withFlashInputPrice(fixture, '2元')
  etag = 'v2'
  clock += 60_000
  status = await sync.sync({ force: true })
  assert.equal(calls, 3)
  assert.equal(requestHeaders[2]['if-none-match'], 'v1')
  assert.equal(status.state, 'live')
  assert.notEqual(status.revision, firstVersion)
  assert.equal(status.changedAt, clock)
  assert.equal(status.timelineCount, 2)
  assert.equal(status.catalog.models['deepseek-flash'].offpeak.input, '2000')
  assert.equal(status.catalog.models['deepseek-v4-pro'].offpeak.input, '4500')
  assert.equal(status.catalog.effectiveFrom, clock)
  assert.equal(status.timeline[0].version, PRICE_BOOK.version)
  assert.equal(status.timeline[1].version, status.revision)
  assert.equal(new Set(getPriceTimeline().map(item => item.book.effectiveFrom)).size, 2)

  // Old receipt uses its original snapshot; a new receipt uses the new one.
  assert.equal(priceCall('deepseek-official', 'deepseek-flash', usage(1000), oldCallAt).costLowNano, '1000000')
  assert.equal(priceCall('deepseek-official', 'deepseek-flash', usage(1000), clock + 1).costLowNano, '2000000')
  assert.equal(priceCall('deepseek-official', 'deepseek-flash', usage(1000), oldCallAt).costLowNano, '1000000')

  const persisted = JSON.parse(await readFile(filePath, 'utf8'))
  assert.equal(persisted.snapshots.length, 1)
  assert.equal(persisted.lastChangedAt, clock)
  assert.equal(persisted.lastSuccessAt, clock)
  assert.equal(persisted.etag, 'v2')

  // A fresh process loads the verified timeline from disk without a network call.
  sync.stop()
  const reopened = createRateSync({
    filePath, now: () => clock, pollMs: 60_000, minRefreshGapMs: 0,
    fetchImpl: async () => { throw new Error('must not fetch during init') },
  })
  await reopened.init()
  assert.equal(getPriceBook().version, status.revision)
  assert.equal(getPriceTimeline().length, 2)
  const restored = reopened.status()
  assert.equal(restored.state, 'live')
  assert.equal(restored.checkedAt, clock)
  assert.equal(restored.revision, status.revision)
  assert.equal(restored.timeline.length, 2)
  assert.equal(restored.timeline[0].version, firstVersion)
  assert.equal(restored.timeline[1].version, status.revision)
  assert.equal(priceCall('deepseek-official', 'deepseek-flash', usage(1000), oldCallAt).costLowNano, '1000000')
  assert.equal(priceCall('deepseek-official', 'deepseek-flash', usage(1000), clock + 1).costLowNano, '2000000')
})

test('network, HTTP, content-type and malformed-price failures keep the last verified catalog and surface the reason', async () => {
  installPriceTimeline([PRICE_BOOK])
  let clock = NOW1
  let reply = () => markdownResponse(fixture, 'v1')
  let calls = 0
  const sync = createRateSync({
    filePath: null, now: () => clock, pollMs: 60_000, minRefreshGapMs: 0,
    fetchImpl: async () => { calls += 1; return reply() },
  })
  await sync.init()
  const good = await sync.sync()
  assert.equal(good.state, 'live')

  const verifyError = async (expected) => {
    clock += 1000
    const status = await sync.sync({ force: true })
    assert.equal(status.state, 'error')
    assert.equal(status.error, expected)
    assert.equal(status.revision, good.revision)
    assert.deepEqual(status.catalog, good.catalog)
    assert.equal(status.timelineCount, good.timelineCount)
    assert.equal(status.checkedAt, NOW1)
    assert.equal(status.attemptedAt, clock)
    assert.equal(status.storageError, null)
    assert.equal(calls >= 2, true)
  }
  reply = () => { throw new TypeError('offline') }
  await verifyError('network')
  reply = () => new Response('nope', { status: 503, headers: { 'content-type': 'text/plain' } })
  await verifyError('http-503')
  reply = () => new Response('{"not":"markdown"}', { status: 200, headers: { 'content-type': 'application/json' } })
  await verifyError('unexpected-response')
  reply = () => markdownResponse(fixture.replace('0.02元', '0.0201元'), 'bad')
  await verifyError('invalid-prices')
  reply = () => markdownResponse('not a pricing page', 'bad')
  await verifyError('invalid-prices')
  reply = () => markdownResponse(fixture.replace('deepseek-v4-pro', 'deepseek-v4-pro'), 'v1')
  // The restored valid page is accepted again; unchanged content keeps the
  // existing snapshot while clearing the error state.
  clock += 1000
  reply = () => new Response(null, { status: 304, headers: { etag: 'v1' } })
  const recovered = await sync.sync({ force: true })
  assert.equal(recovered.state, 'live')
  assert.equal(recovered.error, null)
  assert.equal(recovered.checkedAt, clock)
  assert.equal(recovered.revision, good.revision)
  assert.equal(recovered.timelineCount, good.timelineCount)
})

test('a corrupt cache is ignored without crashing and never replaces bundled prices', async () => {
  installPriceTimeline([PRICE_BOOK])
  const filePath = await tempFile()
  const { mkdir } = await import('node:fs/promises')
  const { dirname } = await import('node:path')
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, '{not json', 'utf8')
  let calls = 0
  const sync = createRateSync({
    filePath, now: () => NOW1, pollMs: 60_000, minRefreshGapMs: 0,
    fetchImpl: async () => { calls += 1; return new Response(null, { status: 304 }) },
  })
  await sync.init()
  assert.equal(calls, 0)
  assert.equal(getPriceBook().version, PRICE_BOOK.version)
  const status = sync.status()
  assert.equal(status.state, 'pending')
  assert.equal(status.storageError, 'cache-ignored')
  assert.equal(status.error, null)
  // A later check can recover and persist a fresh valid cache.
  const live = await sync.sync({ force: true })
  assert.equal(live.state, 'live')
  assert.equal(live.storageError, null)
  assert.equal(JSON.parse(await readFile(filePath, 'utf8')).schema, 1)
})

test('visibility refresh starts a real check, returns checking immediately and rate-limits rapid rechecks', async () => {
  installPriceTimeline([PRICE_BOOK])
  let clock = NOW1
  let calls = 0
  let release
  let fetchStarted
  const started = new Promise(resolve => { fetchStarted = resolve })
  const gate = new Promise(resolve => { release = resolve })
  const sync = createRateSync({
    filePath: null, now: () => clock, pollMs: 60_000, minRefreshGapMs: 30_000,
    fetchImpl: async () => {
      calls += 1
      fetchStarted()
      await gate
      return markdownResponse(fixture, 'v1')
    },
  })
  await sync.init()
  const responsePromise = sync.handleRequest(new Request('http://dsh.local/yuanpulse/rates?refresh=1'))
  await started
  const checkingResponse = await responsePromise
  assert.equal(checkingResponse.status, 200)
  const checking = await checkingResponse.json()
  assert.equal(checking.state, 'checking')
  assert.equal(checking.checking, true)
  assert.equal(checking.revision, PRICE_BOOK.version)
  assert.equal(checking.timelineCount, 1)
  release()
  // Let the in-flight check settle until state is live.
  for (let i = 0; i < 30 && sync.status().checking; i += 1) await new Promise(resolve => setTimeout(resolve, 5))
  const live = sync.status()
  assert.equal(live.state, 'live')
  assert.equal(calls, 1)
  assert.equal(getPriceBook().version, live.revision)

  // Within the 30-second gap, a plain visibility check does not hit the network.
  clock += 10_000
  const throttled = await sync.sync({ force: false })
  assert.equal(calls, 1)
  assert.equal(throttled.state, 'live')

  clock += 30_000
  const again = await sync.sync({ force: false })
  assert.equal(calls, 2)
  assert.equal(again.state, 'live')
  assert.equal(again.checkedAt, clock)
  // A manual force bypasses the minimum gap.
  clock += 1000
  await sync.sync({ force: true })
  assert.equal(calls, 3)

  // The explicit UI action uses force=1, so it checks now even while a
  // previous check happened well inside the 30-second visibility gap.
  clock += 1000
  const forcedResponse = await sync.handleRequest(new Request('http://dsh.local/yuanpulse/rates?refresh=1&force=1'))
  assert.equal(forcedResponse.status, 200)
  await forcedResponse.json()
  for (let i = 0; i < 30 && sync.status().checking; i += 1) await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(calls, 4)
  assert.equal(sync.status().state, 'live')
})

test('host timer runs periodic force checks and stops cleanly on dispose', async () => {
  installPriceTimeline([PRICE_BOOK])
  let calls = 0
  const sync = createRateSync({
    filePath: null, pollMs: 20, minRefreshGapMs: 0,
    fetchImpl: async () => { calls += 1; return markdownResponse(fixture, 'v1') },
  })
  await sync.init()
  const stop = sync.start()
  await new Promise(resolve => setTimeout(resolve, 85))
  stop()
  const settled = calls
  assert.ok(settled >= 2, 'expected at least two timer checks, saw ' + settled)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(calls, settled)
  assert.equal(DEFAULT_POLL_MS, 15 * 60 * 1000)
})
