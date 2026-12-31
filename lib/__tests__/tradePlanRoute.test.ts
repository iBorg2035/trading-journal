import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, etToUtc } from '@/supabase/functions/market-signals/signal'
import { nextTradingDay, prevTradingDay, type Bar, type PlanView } from '../tradePlan'

// The trade-plan route with a stand-in login, stored prices and price feed.
const DAY = '2026-10-21'
const at = (day: string, h: number, m = 0) => etToUtc(day, h, m).getTime() / 1000
const flat = (from: number, to: number): Bar[] => Array.from({ length: (to - from) / 60 }, (_, i) => [from + i * 60, 1000, 1001, 999, 1000, 1])
const dayBars = (day: string) => { const b = flat(at(day, 18) - 86400, at(day, 16)); b[b.length - 100] = [b[b.length - 100][0], 1000, 1050, 950, 1000, 1]; return b }

const state = vi.hoisted(() => ({
  user: 'owner' as string | null, owner: 'owner', dbError: null as string | null, stored: [] as { trading_day: string; bars: unknown }[], feed: (() => []) as (from: number, to: number) => unknown[],
  asked: 0, ownerError: false, // "is this the owner?": how often that was asked, and whether it fails
  reads: [] as number[], // how many stored days each database read brought back
  kept: new Map<string, { at: number; json: string }>(), work: [] as Promise<unknown>[],
}))
// Vercel's data cache: it outlives a server, and hands out an old copy while a new one is made.
vi.mock('next/cache', () => ({
  unstable_cache: (load: () => Promise<unknown>, key: string[], { revalidate }: { revalidate: number }) => async () => {
    const make = async () => { const v = await load(); state.kept.set(key.join(), { at: Date.now(), json: JSON.stringify(v) }); return v }
    const had = state.kept.get(key.join())
    if (!had) return make()
    if (Date.now() - had.at > revalidate * 1000) state.work.push(make().catch(() => {}))
    return JSON.parse(had.json)
  },
}))
vi.mock('@/lib/supabase/sessionUser', () => ({ sessionUser: async () => (state.user ? { id: state.user, email: null } : null) }))
vi.mock('@/lib/yahooBars', () => ({ yahooBars: async (from: number, to: number) => state.feed(from, to) }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    rpc: async (name: string) => {
      if (name !== 'is_owner') throw new Error(`unexpected ${name}`)
      state.asked++
      return state.ownerError ? { data: null, error: { message: 'timeout' } } : { data: state.user === state.owner, error: null }
    },
    from: (table: string) => {
      if (table !== 'market_days') throw new Error(`the card asks every minute: it must not read ${table}`)
      let after = '', before = '', newestFirst = true
      const q = {
        select: () => q, eq: () => q,
        order: (_c: string, o?: { ascending: boolean }) => { newestFirst = o?.ascending === false; return q },
        lt: (_c: string, d: string) => { before = d; return q },
        gt: (_c: string, d: string) => { after = d; return q },
        range: async (a: number, b: number) => {
          if (state.dbError) return { data: null, error: { message: state.dbError } }
          const rows = state.stored.filter(r => r.trading_day > after && r.trading_day < before).sort((x, y) => x.trading_day.localeCompare(y.trading_day) * (newestFirst ? -1 : 1))
          const data = rows.slice(a, b + 1)
          state.reads.push(data.length)
          return { data, error: null }
        },
      }
      return q
    },
  }),
}))

type Body = PlanView & { feedError: string | null; error?: string }
const get = async () => { const r = await (await import('@/app/api/market/trade-plan/route')).GET(); return { status: r.status, body: (await r.json()) as Body } }

const newServer = () => vi.resetModules()

describe('/api/market/trade-plan', { timeout: 30_000 }, () => {
  beforeEach(() => {
    newServer()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(etToUtc(DAY, 9, 45))
    const days: string[] = []
    for (let d = DAY; days.length < 45;) { d = prevTradingDay(d); days.push(d) }
    Object.assign(state, { user: 'owner', owner: 'owner', asked: 0, ownerError: false, dbError: null, reads: [], kept: new Map(), work: [], stored: days.map(d => ({ trading_day: d, bars: dayBars(d) })) })
    state.feed = (from, to) => flat(from, to).filter(b => b[0] < Date.now() / 1000 - 600)
  })
  afterEach(() => { vi.useRealTimers() })

  it('refuses signed-out requests', async () => {
    state.user = null
    expect((await get()).status).toBe(401)
  })
  it('is only for the owner, even once the owner’s plan is ready to hand out', async () => {
    await get()
    await get()
    newServer()
    await get()
    expect(state.asked).toBe(1) // not every minute, nor on every new server
    const plans = () => [...state.kept].filter(([key]) => !key.startsWith('owner,')).map(([, k]) => k.json)
    const before = plans()
    Object.assign(state, { user: 'guest', reads: [] })
    const nothing = async (status: number) => {
      const r = await get()
      expect(r.status).toBe(status)
      expect(Object.keys(r.body)).toEqual(['error'])
    }
    await nothing(403) // on the server that just answered the owner
    newServer()
    await nothing(403)
    Object.assign(state, { user: 'another guest', ownerError: true })
    await nothing(503)
    state.ownerError = false
    await nothing(403) // “couldn’t tell” wasn't kept
    expect(state.reads).toEqual([])
    expect(plans()).toEqual(before)
  })
  it('notices within a day that the journal has another owner', async () => {
    await get()
    state.owner = 'someone else'
    vi.setSystemTime(etToUtc(addDays(DAY, 1), 9, 46))
    newServer()
    await get() // the last time: asked again behind this one
    await Promise.all(state.work)
    newServer()
    expect((await get()).status).toBe(403)
  })
  it('gives today’s plan from 41 stored days, loaded once', async () => {
    const { status, body } = await get()
    expect(status).toBe(200)
    expect(body.base).toMatchObject({ day: DAY, normal: 100, prevHigh: 1050, off: null })
    expect(body).toMatchObject({ today: true, open: 1000, feedError: null })
    await get()
    expect(state.reads).toEqual([14, 14, 13])
  })
  it('keeps the finished past days for the next server, and then only reads the days since', async () => {
    const first = (await get()).body
    newServer()
    expect((await get()).body).toEqual(first)
    expect(state.reads).toEqual([14, 14, 13])

    // The next evening: one new day.
    state.stored.push({ trading_day: DAY, bars: dayBars(DAY) })
    vi.setSystemTime(etToUtc(DAY, 18, 30))
    newServer()
    const { body } = await get()
    expect(state.reads).toEqual([14, 14, 13, 1])
    expect(body.base).toMatchObject({ day: '2026-10-22', prevDay: DAY, off: null })

    // The same answer as working it all out again.
    state.kept.clear()
    newServer()
    expect((await get()).body).toEqual(body)
    expect(state.reads).toEqual([14, 14, 13, 1, 14, 14, 13])
  })
  it('replaces the kept copy after half a day, without anyone waiting for it', async () => {
    await get()
    state.stored.push({ trading_day: DAY, bars: dayBars(DAY) })
    vi.setSystemTime(etToUtc(addDays(DAY, 1), 9, 45))
    newServer()
    await get()
    await Promise.all(state.work)
    expect(state.reads.reduce((a, b) => a + b)).toBe(41 + 1 + 41)
    newServer()
    expect((await get()).body.base).toMatchObject({ prevDay: DAY, off: null })
    expect(state.reads).toHaveLength(7) // nothing more to read
  })
  it('starts over after a long break', async () => {
    await get()
    let d = DAY
    for (let i = 0; i < 15; i++) { state.stored.push({ trading_day: d, bars: dayBars(d) }); d = nextTradingDay(d) }
    vi.setSystemTime(etToUtc(d, 9, 45))
    newServer()
    const { body } = await get()
    expect(body.base).toMatchObject({ day: d, prevDay: prevTradingDay(d), off: null })
    state.kept.clear()
    newServer()
    expect((await get()).body).toEqual(body) // no day in between was skipped
  })
  it('still gives levels when the feed is down', async () => {
    state.feed = () => { throw new Error('Yahoo 429') }
    const { status, body } = await get()
    expect(status).toBe(200)
    expect(body.feedError).toBe('Yahoo 429')
    expect(body.base).toMatchObject({ normal: 100, off: null })
  })
  it('fills in the last session from the feed until it’s saved, without keeping that', async () => {
    const last = state.stored.shift()!, day = last.trading_day
    state.feed = from => (from === at(addDays(day, -1), 18) ? dayBars(day).map(b => [b[0], 1000, Math.min(b[2], 1040), b[3], 1000, 1]) : [])
    expect((await get()).body.base).toMatchObject({ prevDay: day, prevHigh: 1040, off: null })
    state.stored.unshift(last)
    newServer()
    expect((await get()).body.base).toMatchObject({ prevDay: day, prevHigh: 1050, off: null })
  })
  it('stays out when the last session can’t be found, and tries again next time', async () => {
    state.stored.shift()
    state.feed = () => []
    expect((await get()).body.base.off).toMatch(/missing/)
    await get()
    newServer()
    await get()
    expect(state.reads).toHaveLength(9) // it wasn't kept either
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
