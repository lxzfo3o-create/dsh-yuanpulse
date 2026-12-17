import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SESSION_OVERVIEW_SCHEMA,
  compactSession,
  createSessionOverview,
} from '../src/session-overview.js'

function turn(turn, priced, low, high, at = 1000 + turn) {
  return {
    turn, pricedCalls: priced, calls: priced, costLowNano: String(low), costHighNano: String(high),
    lastAt: at, unpricedCalls: 0, privateText: 'must never leave the view',
  }
}

function view({ high = '5000000', low = high, calls = 2, priced = 2, turns = [], gaps = 0 } = {}) {
  return {
    totals: {
      calls, pricedCalls: priced, unpricedCalls: Math.max(0, calls - priced),
      costLowNano: String(low), costHighNano: String(high), totalTokens: 1234,
    },
    gaps: { total: gaps },
    turns, recent: [{ prompt: 'private prompt' }], firstAt: 100, lastAt: 200,
    price: { internal: true },
  }
}

function lease(value, disposed = []) {
  return {
    projections: { values: { yuanPulse: value } },
    [Symbol.dispose]() { disposed.push('disposed') },
  }
}

test('compactSession keeps only accounting numbers, time bounds, and capped chronological sparks', () => {
  const turns = []
  for (let n = 20; n >= 1; n--) turns.push(turn(n, 1, n * 10, n * 20, 5000 + n))
  turns.push(turn(null, 1, 99, 99, 9))
  turns.push(turn(4, 0, 0, 0, 5004))
  const row = compactSession('session-a', view({ high: '12345678901234567890', low: '9', turns, gaps: 3 }))
  assert.deepEqual(Object.keys(row), [
    'id', 'costLowNano', 'costHighNano', 'pricedCalls', 'unpricedCalls',
    'gaps', 'totalTokens', 'firstAt', 'lastAt', 'trend',
  ])
  assert.equal(row.costHighNano, '12345678901234567890')
  assert.equal(row.gaps, 3)
  assert.equal(row.trend.length, 16)
  assert.deepEqual(row.trend[0], { at: 5005, low: '50', high: '100' })
  assert.deepEqual(row.trend[15], { at: 5020, low: '200', high: '400' })
  assert.equal(JSON.stringify(row).includes('private'), false)
  assert.equal('recent' in row, false)
})

test('blank sessions are not returned, but receipt gaps keep a session visible', () => {
  assert.equal(compactSession('empty', view({ high: '0', low: '0', calls: 0, priced: 0 })), null)
  const gaps = compactSession('gapped', view({ high: '0', low: '0', calls: 0, priced: 0, gaps: 2 }))
  assert.equal(gaps.gaps, 2)
  assert.equal(gaps.pricedCalls, 0)
})

test('overview orders most expensive first with exact BigInt comparisons and stable tie breaking', async () => {
  const records = [
    { id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' },
  ]
  const values = {
    a: view({ high: '90071992547409930000' }),
    b: view({ high: '90071992547409940000' }),
    c: view({ high: '90071992547409950000', low: '100' }),
    d: view({ high: '90071992547409950000', low: '200' }),
  }
  const query = {
    async listSessions() { return records },
    async observeSession(id) { return lease(values[id]) },
  }
  const overview = createSessionOverview({ query })
  const data = await overview.get()
  assert.deepEqual(data.sessions.map(row => row.id), ['d', 'c', 'b', 'a'])
  assert.equal(data.schema, SESSION_OVERVIEW_SCHEMA)
  assert.equal(data.totalListed, 4)
})

test('cache coalesces callers, respects TTL, bypasses on force, and leases always dispose', async () => {
  let clock = 1000
  let listCalls = 0
  let observed = 0
  const disposed = []
  let unlock
  const gate = new Promise(resolve => { unlock = resolve })
  const query = {
    async listSessions() { listCalls++; return [{ id: 'one' }, { id: 'two' }] },
    async observeSession(id) {
      observed++
      if (id === 'one') await gate
      if (id === 'two') throw new Error('broken projection')
      return lease(view({ high: '10' }), disposed)
    },
  }
  const overview = createSessionOverview({ query, now: () => clock, ttlMs: 100, concurrency: 1 })
  const first = overview.get()
  const second = overview.get()
  unlock()
  const [a, b] = await Promise.all([first, second])
  assert.equal(a, b)
  assert.equal(listCalls, 1)
  assert.equal(observed, 2)
  assert.deepEqual(disposed, ['disposed'])
  assert.equal(a.skipped, 1)
  assert.deepEqual(a.sessions.map(row => row.id), ['one'])

  await overview.get()
  assert.equal(listCalls, 1)
  clock = 1101
  await overview.get()
  assert.equal(listCalls, 2)
  await overview.get(true)
  assert.equal(listCalls, 3)
  assert.equal(disposed.length, 3)
})

test('collect never exceeds its bounded observation concurrency', async () => {
  let active = 0
  let peak = 0
  const query = {
    async listSessions() { return Array.from({ length: 9 }, (_, i) => ({ id: i })) },
    async observeSession(id) {
      active++; peak = Math.max(peak, active)
      await new Promise(resolve => setTimeout(resolve, 4))
      active--
      return lease(view({ high: String(id) }))
    },
  }
  const overview = createSessionOverview({ query, concurrency: 2 })
  const data = await overview.get()
  assert.equal(data.sessions.length, 9)
  assert.ok(peak <= 2, 'peak concurrency was ' + peak)
})

test('route is same-origin read-only JSON, supports HEAD and refresh, and degrades with 503', async () => {
  let listCalls = 0
  let fail = false
  const query = {
    async listSessions() {
      listCalls++
      if (fail) throw new Error('disk unavailable')
      return [{ id: 's1' }]
    },
    async observeSession(id) { return lease(view({ high: '42' })) },
  }
  const overview = createSessionOverview({ query })
  const get = await overview.handleRequest(new Request('http://127.0.0.1/yuanpulse/sessions'))
  assert.equal(get.status, 200)
  assert.equal(get.headers.get('cache-control'), 'no-store')
  assert.equal(get.headers.get('content-type'), 'application/json; charset=utf-8')
  const body = await get.text()
  assert.equal(JSON.parse(body).sessions[0].costHighNano, '42')
  await overview.handleRequest(new Request('http://127.0.0.1/yuanpulse/sessions'))
  assert.equal(listCalls, 1)
  const forced = await overview.handleRequest(new Request('http://127.0.0.1/yuanpulse/sessions?refresh=1'))
  assert.equal(forced.status, 200)
  await forced.text()
  assert.equal(listCalls, 2)
  const head = await overview.handleRequest(new Request('http://127.0.0.1/yuanpulse/sessions', { method: 'HEAD' }))
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
  assert.equal(Number(head.headers.get('content-length')), new TextEncoder().encode(await (await overview.handleRequest(new Request('http://127.0.0.1/yuanpulse/sessions'))).text()).byteLength)
  const post = await overview.handleRequest(new Request('http://127.0.0.1/yuanpulse/sessions', { method: 'POST' }))
  assert.equal(post.status, 405)
  await post.text()
  fail = true
  overview.invalidate()
  const down = await overview.handleRequest(new Request('http://127.0.0.1/yuanpulse/sessions?refresh=1'))
  assert.equal(down.status, 503)
  assert.equal((await down.json()).error, 'overview-unavailable')
})
