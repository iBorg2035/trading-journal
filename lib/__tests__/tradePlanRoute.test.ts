import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, etToUtc } from '@/supabase/functions/market-signals/signal'
import { prevTradingDay, type Bar, type PlanView } from '../tradePlan'

// The trade-plan route with a stand-in login, stored prices and price feed.
const DAY = '2026-10-21'
const at = (day: string, h: number, m = 0) => etToUtc(day, h, m).getTime() / 1000
const flat = (from: number, to: number): Bar[] => Array.from({ length: (to - from) / 60 }, (_, i) => [from + i * 60, 1000, 1001, 999, 1000, 1])
const dayBars = (day: string) => { const b = flat(at(day, 18) - 86400, at(day, 16)); b[b.length - 100] = [b[b.length - 100][0], 1000, 1050, 950, 1000, 1]; return b }

const state = vi.hoisted(() => ({ user: true, dbError: null as string | null, stored: [] as { trading_day: string; bars: unknown }[], queries: 0, limits: { data: [] as unknown[] | null, error: null as unknown }, feed: (() => []) as (from: number, to: number) => unknown[] }))
vi.mock('@/lib/supabase/sessionUser', () => ({ sessionUser: async () => (state.user ? { id: 'u', email: null } : null) }))
vi.mock('@/lib/yahooBars', () => ({ yahooBars: async (from: number, to: number) => state.feed(from, to) }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (table: string) => {
      if (table !== 'market_days') { // the reader's limits
        const l = { select: () => l, eq: () => l, order: () => l, limit: () => l, maybeSingle: async () => ({ data: { max_loss_per_trade: '185.00', rules_from: null }, error: null }), then: (f: (v: unknown) => unknown) => Promise.resolve(table === 'trades' ? { data: [{ symbol: 'MNQ', entry_qty: '2' }], error: null } : state.limits).then(f) }
        return l
      }
      let before = ''
      const q = {
        select: () => q, eq: () => q, order: () => q,
        lt: (_c: string, d: string) => { before = d; return q },
        range: async (a: number, b: number) => {
          state.queries++
          return state.dbError ? { data: null, error: { message: state.dbError } } : { data: state.stored.filter(r => r.trading_day < before).slice(a, b + 1), error: null }
        },
      }
      return q
    },
  }),
}))

type Body = PlanView & { feedError: string | null; error?: string; limits?: unknown }
const get = async () => { const r = await (await import('@/app/api/market/trade-plan/route')).GET(); return { status: r.status, body: (await r.json()) as Body } }

describe('/api/market/trade-plan', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(etToUtc(DAY, 9, 45))
    const days: string[] = []
    for (let d = DAY; days.length < 45;) { d = prevTradingDay(d); days.push(d) }
    Object.assign(state, { user: true, dbError: null, queries: 0, limits: { data: [{ status: 'active', daily_loss_limit: '600' }], error: null }, stored: days.map(d => ({ trading_day: d, bars: dayBars(d) })) })
    state.feed = (from, to) => flat(from, to).filter(b => b[0] < Date.now() / 1000 - 600)
  })
  afterEach(() => { vi.useRealTimers() })

  it('refuses signed-out requests', async () => {
    state.user = false
    expect((await get()).status).toBe(401)
  })
  it('gives today’s plan from 41 stored days, loaded once', async () => {
    const { status, body } = await get()
    expect(status).toBe(200)
    expect(body.base).toMatchObject({ day: DAY, normal: 100, prevHigh: 1050, off: null })
    expect(body).toMatchObject({ today: true, open: 1000, feedError: null })
    await get()
    expect(state.queries).toBe(3)
  })
  it('adds the reader’s limits, and still answers when they can’t be read', async () => {
    expect((await get()).body.limits).toEqual({ daily: 600, perTrade: 185, contracts: 2 })
    state.limits = { data: null, error: { message: 'down' } }
    expect(await get()).toMatchObject({ status: 200, body: { limits: 'unread', base: { normal: 100 } } })
  })
  it('still gives levels when the feed is down', async () => {
    state.feed = () => { throw new Error('Yahoo 429') }
    const { status, body } = await get()
    expect(status).toBe(200)
    expect(body.feedError).toBe('Yahoo 429')
    expect(body.base).toMatchObject({ normal: 100, off: null })
  })
  it('fills in the last session from the feed when the evening capture missed it', async () => {
    const missed = state.stored.shift()!.trading_day
    state.feed = from => (from === at(addDays(missed, -1), 18) ? dayBars(missed) : [])
    expect((await get()).body.base).toMatchObject({ prevDay: missed, off: null })
  })
  it('stays out when the last session can’t be found, and tries again next time', async () => {
    state.stored.shift()
    state.feed = () => []
    expect((await get()).body.base.off).toMatch(/missing/)
    await get()
    expect(state.queries).toBe(6)
  })
  it('reports a database error instead of guessing, then recovers', async () => {
    state.dbError = 'timeout'
    expect(await get()).toMatchObject({ status: 502, body: { error: 'stored prices: timeout' } })
    state.dbError = null
    expect((await get()).status).toBe(200)
  })
  it('moves on to the next trading day at 6pm', async () => {
    vi.setSystemTime(etToUtc(DAY, 18, 30))
    const { body } = await get()
    expect(body.base.day).toBe('2026-10-22')
    expect(body.today).toBe(false)
  })
})
