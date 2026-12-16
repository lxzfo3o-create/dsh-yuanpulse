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

test('apply registers one locale and both display slots through lifecycle effects', () => {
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
  assert.equal(effects.length, 3)
  assert.equal(locales.length, 1)
  assert.equal(locales[0][0], 'yuanPulse')
  assert.ok(locales[0][1].zh && locales[0][1].en)
  assert.deepEqual(slots.map(slot => slot.name).sort(), ['conversation.chat.turnTail', 'conversation.composer.dock'])
  assert.equal(new Set(slots.map(slot => slot.id)).size, 2)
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
