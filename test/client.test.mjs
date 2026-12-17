import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(await readFile(root + 'package.json', 'utf8'))
const source = await readFile(root + 'client.js', 'utf8')
const host = await readFile(root + 'index.js', 'utf8')
const zhMeta = JSON.parse(await readFile(root + 'locale/zh.json', 'utf8'))
const enMeta = JSON.parse(await readFile(root + 'locale/en.json', 'utf8'))

function boot() {
  let definition
  const sandbox = { window: { __ModuleLoader__: { load(value) { definition = value } } } }
  vm.runInNewContext(source, sandbox, { filename: 'client.js', timeout: 2000 })
  const React = {
    createElement() {}, Fragment: 'fragment',
    useCallback(fn) { return fn }, useEffect() {}, useId() { return ':yp:' },
    useLayoutEffect() {}, useRef() { return { current: null } }, useState(value) { return [value, () => {}] },
  }
  const plugin = definition.factory(name => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  })
  return { definition, plugin }
}

test('client loader registers the exact package id and a React-only factory', () => {
  const { definition, plugin } = boot()
  assert.equal(definition.id, manifest.name)
  assert.equal(typeof definition.factory, 'function')
  assert.deepEqual([...plugin.inject], ['slots', 'locale'])
  assert.deepEqual(Object.keys(plugin.components), ['YuanPulseDock', 'YuanPulseStamp', 'BrandMark', 'Sparkline'])
})

test('every displayed CNY amount has exactly four decimals and rounds half-up for display only', () => {
  const { plugin } = boot()
  const { money, rangeMoney, perMillion, rateRange } = plugin.formatters
  assert.equal(money('1853827840'), '¥1.8538')
  assert.equal(money('102261040'), '¥0.1023')
  assert.equal(money('123450000'), '¥0.1235')
  assert.equal(money('123449999'), '¥0.1234')
  assert.equal(money('50000'), '¥0.0001')
  assert.equal(money('49999'), '¥0.0000')
  assert.equal(money('0'), '¥0.0000')
  assert.equal(money('999999999999'), '¥1,000.0000')
  assert.equal(money('100000000000000000'), '¥100,000,000.0000')
  assert.equal(rangeMoney('102261040', '204522080'), '¥0.1023 – ¥0.2045')
  assert.equal(perMillion('20'), '¥0.0200')
  assert.equal(perMillion('1000'), '¥1.0000')
  assert.equal(perMillion('13500'), '¥13.5000')
  assert.equal(rateRange('20', '40'), '¥0.0200–¥0.0400')
  for (const rendered of [money('1853827840'), rangeMoney('1', '999999999999'), rateRange('20', '40')]) {
    const amounts = rendered.match(/¥[\d,]+\.\d+/g) || []
    assert.ok(amounts.length > 0)
    for (const amount of amounts) assert.match(amount, /^¥[\d,]+\.\d{4}$/)
    assert.equal(rendered.match(/¥/g).length, amounts.length)
  }
})

test('apply registers locale, two display slots and the sidebar cost column through lifecycle effects', () => {
  const { plugin } = boot()
  const slots = [], locales = [], effects = []
  plugin.apply({
    effect(fn, label) { effects.push(label); return fn() },
    locale: { register(ns, table) { locales.push([ns, table]); return () => {} } },
    slots: {
      inject(name, fn) { fn(); return () => {} },
      register(options) { slots.push(options); return () => {} },
    },
  })
  assert.equal(effects.length, 4)
  assert.equal(locales.length, 1)
  assert.equal(locales[0][0], 'yuanPulse')
  assert.ok(locales[0][1].zh && locales[0][1].en)
  assert.deepEqual(slots.map(slot => slot.name).sort(), [
    'conversation.chat.turnTail', 'conversation.composer.dock', 'sidebar.session.row.trailing',
  ])
  assert.equal(new Set(slots.map(slot => slot.id)).size, 3)
})

test('zh and en client dictionaries have identical non-empty keys', () => {
  const { plugin } = boot()
  const { zh, en } = plugin.components ? (() => {
    // Access the registered copy through the public apply contract.
    let table
    plugin.apply({
      effect(fn) { fn() },
      locale: { register(ns, value) { table = value } },
      slots: { inject() {}, register() { return () => {} } },
    })
    return table
  })() : {}
  assert.ok(Object.keys(zh).length >= 100)
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const key of Object.keys(zh)) {
    assert.equal(typeof zh[key], 'string', key)
    assert.ok(zh[key].length > 0 && en[key].length > 0, key)
  }
})

test('localized display metadata is complete and distinct', () => {
  for (const [locale, meta] of [['zh', zhMeta.meta], ['en', enMeta.meta]]) {
    assert.ok(meta.title.length > 5, locale)
    assert.ok(meta.description.length > 30, locale)
    assert.equal(meta.detail, 'docs/DETAIL.md')
  }
  assert.notEqual(zhMeta.meta.title, enMeta.meta.title)
  assert.match(zhMeta.meta.title, /元息/)
  assert.match(enMeta.meta.title, /YuanPulse/)
})

test('client selects the price effective when each receipt arrived, never a later snapshot', () => {
  const { plugin } = boot()
  const { priceAtTime, isRateStatus } = plugin.formatters
  const oldBook = { version: 'old', effectiveFrom: 100, models: { flash: { offpeak: { input: '1000' } } } }
  const newBook = { version: 'new', effectiveFrom: 200, models: { flash: { offpeak: { input: '2000' } } } }
  const fallback = { version: 'bundled', effectiveFrom: 0, models: { flash: { offpeak: { input: '900' } } } }
  const timeline = [oldBook, newBook]
  assert.equal(priceAtTime(timeline, fallback, 50), fallback)
  assert.equal(priceAtTime(timeline, fallback, 100), oldBook)
  assert.equal(priceAtTime(timeline, fallback, 199), oldBook)
  assert.equal(priceAtTime(timeline, fallback, 200), newBook)
  assert.equal(priceAtTime(timeline, fallback, 2000), newBook)
  assert.equal(priceAtTime([], fallback, 200), fallback)
  assert.equal(priceAtTime([{ effectiveFrom: '200' }], fallback, 300), fallback)
  assert.equal(priceAtTime(null, fallback, 300), fallback)
  assert.equal(priceAtTime(timeline, null, 300), newBook)
  assert.equal(priceAtTime(timeline, null, 50).version, undefined)
  assert.equal(isRateStatus({ catalog: { version: 'v', effectiveFrom: 1, models: {} }, timeline: [] }), true)
  assert.equal(isRateStatus({ catalog: { version: 'v', effectiveFrom: 1, models: {} } }), false)
  assert.equal(isRateStatus(null), false)
  assert.equal(isRateStatus([]), false)
})

test('sync status helper distinguishes pending, checking, live, failure, and unreachable host status', () => {
  const { plugin } = boot()
  const { syncDisplay } = plugin.formatters
  const t = key => key
  const status = { catalog: { version: 'v', effectiveFrom: 1, models: {} }, timeline: [] }
  assert.equal(syncDisplay({ data: { ...status, state: 'checking', checking: true, checkedAt: 10 } }, t).state, 'checking')
  assert.equal(syncDisplay({ data: { ...status, state: 'live', checkedAt: 10 } }, t).state, 'live')
  assert.equal(syncDisplay({ data: { ...status, state: 'live', error: 'invalid-prices', checkedAt: 10 } }, t).state, 'error')
  assert.equal(syncDisplay({ data: { ...status, state: 'pending', checkedAt: null } }, t).state, 'pending')
  assert.equal(syncDisplay({ data: null, unreachable: true }, t).state, 'unreachable')
  assert.equal(syncDisplay({ data: null, unreachable: false }, t).state, 'pending')
  assert.equal(syncDisplay(null, t).state, 'pending')
})

test('font size preference is bounded, half-point stepped, and safe without storage', () => {
  const f = boot().plugin.formatters
  assert.equal(f.clampFontSize(undefined), 12.5)
  assert.equal(f.clampFontSize(''), 12.5)
  assert.equal(f.clampFontSize('nonsense'), 12.5)
  assert.equal(f.clampFontSize(2), 11)
  assert.equal(f.clampFontSize(99), 16)
  assert.equal(f.clampFontSize('13.3'), 13.5)
  assert.equal(f.clampFontSize('14.4'), 14.5)
  assert.equal(f.fontSizeLabel('14'), '14px')
  assert.equal(f.fontSizeLabel(null), '12.5px')
  const values = new Map()
  const storage = { getItem: key => values.has(key) ? values.get(key) : null, setItem: (key, value) => values.set(key, value) }
  assert.equal(f.readFontPreference(storage), 12.5)
  assert.equal(f.saveFontPreference('20', storage), 16)
  assert.equal(values.get('dsh-yuanpulse.font-size'), '16')
  assert.equal(f.readFontPreference(storage), 16)
  assert.equal(f.readFontPreference({ getItem() { throw new Error('denied') } }), 12.5)
  assert.equal(f.saveFontPreference('12', { setItem() { throw new Error('denied') } }), 12)
})

test('overview validator accepts only bounded accounting-only rows', () => {
  const { isSessionOverview, isNanoString } = boot().plugin.formatters
  const row = {
    id: 's1', costLowNano: '10', costHighNano: '20', pricedCalls: 1, unpricedCalls: 0,
    gaps: 0, totalTokens: 22, firstAt: 1, lastAt: 2, trend: [{ at: 2, low: '10', high: '20' }],
  }
  const good = { schema: 1, generatedAt: 100, sessions: [row], skipped: 0 }
  assert.equal(isSessionOverview(good), true)
  assert.equal(isSessionOverview({ ...good, sessions: [] }), true)
  assert.equal(isSessionOverview(null), false)
  assert.equal(isSessionOverview({ ...good, schema: 2 }), false)
  assert.equal(isSessionOverview({ ...good, generatedAt: NaN }), false)
  assert.equal(isSessionOverview({ ...good, sessions: [{ ...row, id: '' }] }), false)
  assert.equal(isSessionOverview({ ...good, sessions: [{ ...row, costLowNano: 10 }] }), false)
  assert.equal(isSessionOverview({ ...good, sessions: [{ ...row, costHighNano: '-1' }] }), false)
  assert.equal(isSessionOverview({ ...good, sessions: [{ ...row, costHighNano: '01' }] }), false)
  assert.equal(isSessionOverview({ ...good, sessions: [{ ...row, pricedCalls: -1 }] }), false)
  assert.equal(isSessionOverview({ ...good, sessions: [{ ...row, gaps: '2' }] }), false)
  assert.equal(isSessionOverview({ ...good, sessions: [{ ...row, firstAt: 'yesterday' }] }), false)
  assert.equal(isSessionOverview({ ...good, sessions: [{ ...row, trend: Array(17).fill(row.trend[0]) }] }), false)
  assert.equal(isSessionOverview({ ...good, sessions: [{ ...row, trend: [{ at: 1, low: '1', high: 2 }] }] }), false)
  assert.equal(isSessionOverview({ ...good, recent: [{ secret: 'never' }] }), true)
  assert.equal(isNanoString('0'), true)
  assert.equal(isNanoString(''), false)
  assert.equal(isNanoString('1.5'), false)
  assert.equal(isNanoString(42), false)
})

test('session sorting keeps BigInt precision, tie-breaks deterministically, and never mutates', () => {
  const { sortSessionRows, summarizeSessions } = boot().plugin.formatters
  const plain = value => JSON.parse(JSON.stringify(value))
  const rows = [
    { id: 'a', costLowNano: '90071992547409930000', costHighNano: '90071992547409930000', pricedCalls: 1, lastAt: 10 },
    { id: 'b', costLowNano: '90071992547409940000', costHighNano: '90071992547409940000', pricedCalls: 1, lastAt: 9 },
    { id: 'c', costLowNano: '100', costHighNano: '90071992547409940000', pricedCalls: 1, lastAt: 8 },
    { id: 'd', costLowNano: '200', costHighNano: '90071992547409940000', pricedCalls: 1, lastAt: 7 },
    { id: 'e', costLowNano: '1', costHighNano: '1', pricedCalls: 0, unpricedCalls: 2, lastAt: 99 },
  ]
  const copy = rows.slice()
  assert.deepEqual(sortSessionRows(rows, 'expensive').map(row => row.id), ['b', 'd', 'c', 'a', 'e'])
  assert.deepEqual(sortSessionRows(rows, 'recent').map(row => row.id), ['e', 'a', 'b', 'c', 'd'])
  assert.deepEqual(rows, copy)
  assert.deepEqual(plain(summarizeSessions(rows)), {
    low: '180143985094819870300', high: '360287970189639750000',
  })
  assert.deepEqual(plain(summarizeSessions(null)), { low: '0', high: '0' })
  assert.deepEqual(plain(summarizeSessions([{ pricedCalls: 0, costLowNano: '9', costHighNano: '99' }])), { low: '0', high: '0' })
})

test('cost spark geometry stays exact enough for display and handles single, zero, and capped sequences', () => {
  const { trendGeometry, trendPointsFromTurns } = boot().plugin.formatters
  const plain = value => JSON.parse(JSON.stringify(value))
  const one = trendGeometry([{ at: 1, high: '5', low: '5' }], 132, 36)
  assert.ok(one)
  assert.equal(one.line, 'M66.00 5.00')
  assert.equal(one.area, null)
  assert.deepEqual(plain(one.points), [[66, 5]])
  assert.equal(trendGeometry([], 132, 36), null)
  assert.equal(trendGeometry(null, 132, 36), null)
  assert.equal(trendGeometry([{ high: 5 }], 132, 36), null)
  const zero = trendGeometry([{ high: '0' }, { high: '0' }], 132, 36)
  assert.equal(zero.line, 'M4.00 32.00 L128.00 32.00')
  const large = trendGeometry([{ high: '1000000000000000000000000000000' }, { high: '500000000000000000000000000000' }], 132, 36)
  assert.deepEqual(plain(large.points), [[4, 5], [128, 18.5]])
  assert.ok(large.area.startsWith('M4.00 5.00'))
  const many = Array.from({ length: 20 }, (_, index) => ({ at: index, high: String(index + 1) }))
  const capped = trendGeometry(many, 132, 36)
  assert.equal(capped.points.length, 16)
  assert.ok(capped.points[0][1] > capped.points[15][1])
  const turns = [
    { turn: 5, pricedCalls: 1, firstAt: 10, lastAt: 20, costLowNano: '10', costHighNano: '20' },
    { turn: 4, pricedCalls: 0, firstAt: 9, lastAt: 9, costLowNano: '0', costHighNano: '0' },
    { turn: 3, pricedCalls: 2, firstAt: 6, lastAt: 8, costLowNano: '5', costHighNano: '8' },
  ]
  assert.deepEqual(plain(trendPointsFromTurns(turns)), [
    { at: 8, low: '5', high: '8' }, { at: 20, low: '10', high: '20' },
  ])
})

test('overview labels use shared money formatting and hide private identifiers behind titles when known', () => {
  const { sessionDisplayName, sessionCostText } = boot().plugin.formatters
  const t = (key, params) => key + (params ? JSON.stringify(params) : '')
  assert.equal(sessionDisplayName({ id: 'abc' }, { byId: { abc: { displayTitle: 'Project alpha' } } }, t), 'Project alpha')
  assert.match(sessionDisplayName({ id: 'a-very-long-session-id-12345678' }, null, t), /overview\.untitled/)
  const priced = { pricedCalls: 2, unpricedCalls: 0, costLowNano: '123450000', costHighNano: '123450000' }
  assert.equal(sessionCostText(priced, t), '¥0.1235')
  assert.equal(sessionCostText({ ...priced, costLowNano: '100000000', costHighNano: '200000000' }, t), '¥0.1000 – ¥0.2000')
  assert.equal(sessionCostText({ pricedCalls: 0, unpricedCalls: 1 }, t), 'common.unpriced')
  assert.equal(sessionCostText({ pricedCalls: 0, unpricedCalls: 0 }, t), 'session.noReceipt')
})

test('host entry stays a named projection and rate-sync module with zero direct network calls', () => {
  assert.match(host, /export const inject = \['sessionProjections'\]/)
  assert.match(host, /export async function apply\(ctx\)/)
  assert.doesNotMatch(host, /export default\b/)
  assert.doesNotMatch(host, /\b(fetch|setInterval|setTimeout|registerTool)\b/)
  assert.match(host, /from '\.\/src\/rate-sync\.js'/)
  assert.match(host, /createRateSync\(\)/)
  assert.match(host, /ctx\.sessionProjections\.register\(yuanPulseProjection\)/)
  assert.match(host, /sub\.webServer\.register\(/)
  assert.match(host, /path: RATE_ROUTE_PATH/)
})
