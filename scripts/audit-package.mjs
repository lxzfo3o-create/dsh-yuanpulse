#!/usr/bin/env node
/**
 * Static release audit for YuanPulse. No network, no model, no install scripts.
 * Exit code 0 only when every check succeeds.
 */
import { readFile, stat } from 'node:fs/promises'
import { dirname, join, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const checks = []
function check(label, condition, detail = '') {
  checks.push({ label, ok: Boolean(condition), detail })
  console.log((condition ? '  ok   ' : '  FAIL ') + label + (detail ? ' — ' + detail : ''))
}
const exists = async path => {
  try { return (await stat(path)).isFile() } catch { return false }
}
const inside = path => {
  const rel = relative(root, resolve(root, path))
  return rel !== '' && !rel.startsWith('..' + sep) && rel !== '..' && !normalize(path).startsWith('..')
}

const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const patch = await readFile(join(root, 'cordis.patch.yml'), 'utf8')
const host = await readFile(join(root, 'index.js'), 'utf8')
const client = await readFile(join(root, 'client.js'), 'utf8')
const pricing = await readFile(join(root, 'src/pricing.js'), 'utf8')
const projection = await readFile(join(root, 'src/projection.js'), 'utf8')
const rateSync = await readFile(join(root, 'src/rate-sync.js'), 'utf8')
const overview = await readFile(join(root, 'src/session-overview.js'), 'utf8')
const readme = await readFile(join(root, 'README.md'), 'utf8')
const zh = JSON.parse(await readFile(join(root, 'locale/zh.json'), 'utf8'))
const en = JSON.parse(await readFile(join(root, 'locale/en.json'), 'utf8'))

console.log('\nYuanPulse package audit')
check('package name and version', manifest.name === '@local/dsh-yuanpulse' && manifest.version === '1.1.0')
check('host patch inserts matching package id', patch.includes('id: yuanpulse') && patch.includes("name: '@local/dsh-yuanpulse'"))
check('host imports projection, rate-sync, and session-overview modules',
  host.includes("from './src/projection.js'") && host.includes("from './src/rate-sync.js'") &&
  host.includes("from './src/session-overview.js'"))
check('host uses named ESM exports (no conflicting default)', /export\s+(const|function)\s+name\b/.test(host) && /export\s+(async\s+)?function\s+apply\b/.test(host) && !/export\s+default\b/.test(host))
check('host only injects sessionProjections', host.includes("export const inject = ['sessionProjections']"))
check('host registers one projection and two local read-only routes',
  (host.match(/\.register\(/g) || []).length === 3 && (host.match(/sub\.webServer\.register\(/g) || []).length === 2 &&
  host.includes('ctx.sessionProjections.register(yuanPulseProjection)') &&
  host.includes('sub.webServer.register({') && host.includes('path: RATE_ROUTE_PATH') &&
  host.includes('resource: request => rateSync.handleRequest(request)') &&
  host.includes('path: SESSION_ROUTE_PATH') && host.includes('resource: request => sessionOverview.handleRequest(request)') &&
  host.includes("ctx.inject(['sessionQuery', 'webServer']"))
check('host schedules rate sync through injected lifecycle effects only',
  host.includes('const rateSync = createRateSync()') && host.includes('await rateSync.init()') &&
  host.includes('void rateSync.sync({ force: true })') && host.includes('return () => stop()'))
const runtimeFilesPresent = await Promise.all(['index.js', 'client.js', 'icon.svg', 'package.json', 'src/rate-sync.js', 'src/session-overview.js'].map(file => exists(join(root, file))))
check('package exports declared runtime entry points', runtimeFilesPresent.every(Boolean) && manifest.exports['.'] === './index.js' && manifest.exports['./client'] === './client.js')
check('patch, runtime modules, and release documents are in files', ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'locale', 'src', 'docs', 'LICENSE', 'CHANGELOG.md', 'README.md', 'README.en.md'].every(item => manifest.files.includes(item)))

for (const [locale, data] of [['zh', zh], ['en', en]]) {
  check(locale + ' metadata has title, description, and existing detail document', Boolean(data.meta?.title && data.meta?.description && data.meta?.detail) && await exists(join(root, data.meta.detail)))
  check(locale + ' title and description are product-specific', !/My decoration|Draws a badge/i.test(JSON.stringify(data)))
}

const icon = await stat(join(root, 'icon.svg')).catch(() => null)
const iconText = await readFile(join(root, 'icon.svg'), 'utf8').catch(() => '')
check('original icon is an SVG within 256 KiB', Boolean(icon?.isFile()) && icon.size > 200 && icon.size <= 256 * 1024 && iconText.includes('<svg') && iconText.includes('</svg>') && !/<(script|foreignObject|image)\b/i.test(iconText))
check('icon is exported from package.json', manifest.exports['./icon'] === './icon.svg' && manifest.icon === './icon.svg')
check('detail document stays below 1 MiB', (await stat(join(root, 'docs/DETAIL.md')).then(item => item.size).catch(() => Infinity)) < 1024 * 1024)
check('readme exists and documents limitations', (await readFile(join(root, 'README.md'), 'utf8')).includes('必须知道的边界'))
check('readme explains automatic official price synchronization', /自动同步|联网同步/.test(readme) && /15\s*分钟/.test(readme) && /ETag/.test(readme))
check('bilingual README, MIT license, changelog, and CI are present',
  await exists(join(root, 'README.en.md')) && await exists(join(root, 'LICENSE')) &&
  (await readFile(join(root, 'LICENSE'), 'utf8')).includes('MIT License') &&
  await exists(join(root, 'CHANGELOG.md')) && (await readFile(join(root, 'CHANGELOG.md'), 'utf8')).includes('## [1.1.0]') &&
  await exists(join(root, '.github/workflows/ci.yml')))
const englishReadme = await readFile(join(root, 'README.en.md'), 'utf8').catch(() => '')
check('documentation covers the cost overview, sparklines, and font control',
  /最贵会话|会话总览/.test(readme) && /趋势|sparkline/i.test(readme) && /字号|字体/.test(readme) &&
  /most expensive|cost overview/i.test(englishReadme) && /sparkline/i.test(englishReadme) && /font size/i.test(englishReadme))

const forbidden = [
  [/\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(/, 'network call'],
  [/\b(setInterval|setTimeout)\s*\(/, 'timer'],
  [/\b(execSync|spawn|execFile|fork)\s*\(/, 'child process'],
  [/from\s+['"](https?|node:http|node:net|node:child_process)/, 'network/process import'],
]
for (const [label, source] of [['host', host], ['pricing', pricing], ['projection', projection], ['session overview', overview]]) {
  const hits = forbidden.filter(([pattern]) => pattern.test(source)).map(([, name]) => name)
  check(label + ' contains no network, timer, or process side effects', hits.length === 0, hits.join(', '))
}
const clientFetchCalls = client.match(/\bfetch\s*\(/g) || []
check('client network calls are only same-origin GET reads of local rate and overview routes',
  clientFetchCalls.length === 2 &&
  client.includes("const RATE_STATUS_PATH = '/yuanpulse/rates'") &&
  client.includes("const SESSION_STATUS_PATH = '/yuanpulse/sessions'") &&
  client.includes("'?refresh=1&force=1'") &&
  client.includes("await fetch(RATE_STATUS_PATH + query, {") &&
  client.includes("await fetch(SESSION_STATUS_PATH + query, {") &&
  (client.match(/method: 'GET'/g) || []).length === 2 &&
  (client.match(/credentials: 'same-origin'/g) || []).length === 2 &&
  !/\b(XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(/.test(client) &&
  !/from\s+['"](https?|node:http|node:net|node:child_process)/.test(client))
const clientTimerCalls = client.match(/\b(setTimeout|setInterval)\s*\(/g) || []
check('client timers are limited to ledger-open polling, a request timeout, and a cleaned-up overview poll',
  clientTimerCalls.filter(call => call.startsWith('setTimeout')).length === 2 &&
  clientTimerCalls.filter(call => call.startsWith('setInterval')).length === 1 &&
  client.includes('if (!enabled) return undefined') && client.includes('clearTimeout(timer)') &&
  client.includes('clearTimeout(abortTimer)') && client.includes('clearInterval(overviewStore.timer)') &&
  client.includes('if (overviewStore.listeners.size > 0) return') &&
  client.includes("document.visibilityState !== 'hidden'") && client.includes('controller.abort()') &&
  !/\b(execSync|spawn|execFile|fork)\s*\(/.test(client))

const rateImports = [...rateSync.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(match => match[1])
const allowedRateImports = new Set(['node:crypto', 'node:fs/promises', 'node:os', 'node:path', './pricing.js'])
check('rate sync imports only crypto, filesystem, os, path and its local pricing module',
  rateImports.length === 5 && rateImports.every(name => allowedRateImports.has(name)))
const officialUrls = rateSync.match(/https?:\/\/[^\s'"`)]+/g) || []
check('rate sync targets only the official Chinese pricing document',
  officialUrls.length === 1 && officialUrls[0] === 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md' &&
  rateSync.includes("export const OFFICIAL_PRICING_URL = 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md'") &&
  rateSync.includes('await fetchImpl(OFFICIAL_PRICING_URL, {') && rateSync.includes('response = await fetchImpl(') &&
  rateSync.includes('globalThis.fetch'))
check('rate sync request is anonymous read-only revalidation',
  rateSync.includes("method: 'GET'") && rateSync.includes("credentials: 'omit'") &&
  rateSync.includes("redirect: 'error'") && rateSync.includes("cache: 'no-store'") &&
  rateSync.includes("referrerPolicy: 'no-referrer'") &&
  rateSync.includes("'user-agent': 'yuanpulse-rate-sync/1.0 (read-only local DSH pricing check)'") &&
  !/\b(POST|PUT|PATCH|DELETE)\b\s*:?\s*['"]|authorization\s*:|Cookie\s*:/.test(rateSync))
check('rate sync validates before install and keeps bundled snapshots on failure',
  rateSync.includes('parseOfficialPricing(document)') && rateSync.includes('fingerprintModels(parsed) !== fingerprintModels(current.models)') &&
  rateSync.includes('installPriceTimeline([PRICE_BOOK, ...cache.snapshots])') &&
  rateSync.includes("lastError = 'invalid-prices'") && rateSync.includes('await persist()'))
check('rate sync uses a 15-minute host timer and a bounded verified cache',
  rateSync.includes('export const DEFAULT_POLL_MS = 15 * 60 * 1000') && rateSync.includes('timer = setInterval(') &&
  rateSync.includes('const MAX_SNAPSHOTS = 128') && rateSync.includes('const MAX_BODY_BYTES = 512 * 1024') &&
  rateSync.includes('schema: RATE_SYNC_SCHEMA') && rateSync.includes('parseCached('))
check('session overview is a pure local rollup with no model, prompt, credential, or recent-call fields',
  !/\b(fetch|XMLHttpRequest|WebSocket|EventSource|setInterval|setTimeout)\s*\(/.test(overview) &&
  !/\b(readFile|writeFile|localStorage|sessionStorage|process\.env)\b/.test(overview) &&
  overview.includes('costLowNano: nanoDigits(totals.costLowNano)') &&
  overview.includes('costHighNano: nanoDigits(totals.costHighNano)') &&
  overview.includes('projectionMode: \'all\'') && !/\b(apiKey|authorization|cookie|systemPrompt|promptText)\b/i.test(overview))
check('host retains one session projection registration and adds no tool, prompt, or agent',
  (host.match(/sessionProjections\.register\(/g) || []).length === 1 &&
  !/\b(fetch|XMLHttpRequest|WebSocket|EventSource|setInterval|setTimeout)\s*\(/.test(host))
check('host does not register prompts, tools, or agents', !/\b(prompts?|tools?|agents?|llm|completion)\b\s*\.\s*(register|add|push)|registerTool|systemPrompt\s*[:=]/.test(host + projection + overview))
check('client registers exactly three quiet display slots', (client.match(/ctx\.slots\.register\(/g) || []).length === 3)
check('client does not do its own money arithmetic with float', !/parseFloat\s*\(|Number\s*\([^)]*(Cost|cost|Nano|nano)/.test(client))

// Parse both runtime scripts without executing application code.
new vm.Script(host.replace(/^\s*import .*$/gm, '').replace(/^\s*export\s+/gm, ''), { filename: 'index.js' })
check('host JavaScript parses', true)
let loaded
const sandbox = {
  window: { __ModuleLoader__: { load(definition) { loaded = definition } } },
}
vm.runInNewContext(client, sandbox, { filename: 'client.js', timeout: 2000 })
check('client loads via the DSH module loader', loaded?.id === manifest.name && typeof loaded?.factory === 'function')
if (typeof loaded?.factory === 'function') {
  const React = {
    createElement() {}, Fragment: 'fragment', useCallback(fn) { return fn }, useEffect() {}, useId() { return 'yp' },
    useLayoutEffect() {}, useRef() { return { current: null } }, useState(value) { return [value, () => {}] },
  }
  const plugin = loaded.factory(name => {
    if (name === 'react') return React
    throw new Error('unexpected client require: ' + name)
  })
  check('client injects only slots and locale', JSON.stringify(plugin.inject) === JSON.stringify(['slots', 'locale']))
  const slots = [], locales = []
  plugin.apply({
    effect(fn) { fn() },
    locale: { register(ns, bundle) { locales.push([ns, bundle]) } },
    slots: {
      inject(name, fn) { fn() },
      register(options) { slots.push(options); return () => {} },
    },
  })
  check('client registers dock, turn stamp, and sidebar cost slots with stable ids', slots.map(slot => slot.name).sort().join(',') === 'conversation.chat.turnTail,conversation.composer.dock,sidebar.session.row.trailing' && slots.every(slot => slot.id.startsWith('yuanpulse.') && slot.order > 0))
  check('client locale contains both languages', locales.length === 1 && locales[0][0] === 'yuanPulse' && locales[0][1].zh && locales[0][1].en)
}

const failed = checks.filter(item => !item.ok)
console.log('\n' + (checks.length - failed.length) + '/' + checks.length + ' checks passed.')
if (failed.length > 0) process.exitCode = 1
