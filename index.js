/**
 * YuanPulse host entry.
 *
 * Accounting is still a pure session projection. A separate, read-only rate
 * service watches DeepSeek's public pricing page on a timer, persists only
 * that public price catalog, and exposes its status on a local GET route.
 * There is no model call, prompt section, tool, or credential access.
 */
import { yuanPulseProjection } from './src/projection.js'
import { RATE_ROUTE_PATH, createRateSync } from './src/rate-sync.js'
import { SESSION_ROUTE_PATH, createSessionOverview } from './src/session-overview.js'

export const name = '@local/dsh-yuanpulse'
export const inject = ['sessionProjections']

export async function apply(ctx) {
  const rateSync = createRateSync()
  await rateSync.init()
  await ctx.sessionProjections.register(yuanPulseProjection)

  ctx.effect(() => {
    const stop = rateSync.start()
    void rateSync.sync({ force: true }).catch(() => {})
    return () => stop()
  })

  // webServer is optional: without it the projection still works and the
  // host still refreshes its in-memory catalog. The DSH GUI provides it.
  ctx.inject(['webServer'], (sub) => {
    sub.effect(() => sub.webServer.register({
      kind: 'exact',
      path: RATE_ROUTE_PATH,
      resource: request => rateSync.handleRequest(request),
    }))
  })

  // A separate read model over the existing per-session projections powers
  // the sidebar cost chip and the ledger's cross-session overview. It is
  // optional too, and stays entirely local (no model, no prompt content).
  ctx.inject(['sessionQuery', 'webServer'], (sub) => {
    const sessionOverview = createSessionOverview({ query: sub.sessionQuery })
    sub.effect(() => sub.webServer.register({
      kind: 'exact',
      path: SESSION_ROUTE_PATH,
      resource: request => sessionOverview.handleRequest(request),
    }))
  })
}
