import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import type { SupabaseClient } from '@supabase/supabase-js'
import { handClosed, loadRanges, MAX_ASKED, withRanges } from '@/lib/tradeRange'
import { as, emptyProject, files, signIn } from './project'

const trade = (over: Record<string, unknown> = {}) => ({
  date: '2030-01-07', time: '10:05:12', exit_time: '10:10:40', symbol: 'MNQ', side: 'long',
  entry_price: 20000, exit_price: 20010, mae_price: null as number | null, mfe_price: null as number | null,
  entry_qty: 2, exit_qty: 2, point_value: 2, fees: 2, gross_pnl: 40, net_pnl: 38, exit_reason: 'Manual' as string | null, ...over,
})

// The real database function, on made-up prices: 10:00-10:59 ET on 2030-01-07, each minute
// trading 5 points either side of 20,000, apart from the minutes set below.
describe('trade_ranges', () => {
  let db: PGlite, owner: string, guest: string
  const at = (hhmm: string) => Date.parse(`2030-01-07T${hhmm}:00-05:00`) / 1000
  const client = (who: string) => ({
    rpc: async (name: string, args: { p_trades: unknown }) => {
      const rows = await as<{ r: unknown }>(db, who, `select public.${name}($1::jsonb) r`, [JSON.stringify(args.p_trades)])
      return { data: rows[0].r, error: null }
    },
  }) as unknown as SupabaseClient
  const range = async (t: ReturnType<typeof trade>, who = owner) => [...(await loadRanges(client(who), [t]))!.values()][0] ?? null

  beforeAll(async () => {
    db = await emptyProject()
    await db.exec(files.map(f => f.sql).join(''))
    owner = await signIn(db)
    guest = await signIn(db)
    const special: Record<string, [number, number]> = { '10:05': [20090, 19910], '10:07': [20030, 19998], '10:08': [20012, 19985], '10:10': [20080, 19920] }
    const bars = Array.from({ length: 60 }, (_, m) => `10:${String(m).padStart(2, '0')}`)
      .filter(m => m < '10:30' || m > '10:39') // ten minutes are missing
      .map(m => { const [h, l] = special[m] ?? [20011, 19995]; return [at(m), 20000, h, l, 20000, 1] })
    const midnight = [['23:50', 20011, 19995], ['23:51', 20044, 19990], ['23:52', 20011, 19995]].map(([m, h, l]) => [Date.parse(`2030-01-07T${m}:00-05:00`) / 1000, 20000, h, l, 20000, 1])
    const after = [['00:00', 20011, 19960], ['00:01', 20011, 19995]].map(([m, h, l]) => [Date.parse(`2030-01-08T${m}:00-05:00`) / 1000, 20000, h, l, 20000, 1])
    const filler = Array.from({ length: 7 }, (_, i) => [Date.parse(`2030-01-07T23:${53 + i}:00-05:00`) / 1000, 20000, 20011, 19995, 20000, 1])
    await db.query(`insert into market_days (symbol, trading_day, source, bars, bar_count) values ('MNQ', '2030-01-07', 'yahoo', $1, 50), ('MNQ', '2030-01-08', 'yahoo', $2, 12)`,
      [JSON.stringify(bars), JSON.stringify([...midnight, ...filler, ...after])])
  }, 60_000)
  afterAll(() => db?.close())

  it('gives a long its lowest and highest price, leaving out the minutes it opened and closed in', async () => {
    expect(await range(trade())).toEqual({ worst: 19985, best: 20030 })
  })
  it('turns them round for a short', async () => {
    expect(await range(trade({ side: 'short' }))).toEqual({ worst: 20030, best: 19985 })
  })
  it('counts the entry and exit prices themselves', async () => {
    expect(await range(trade({ entry_price: 19950, exit_price: 20070 }))).toEqual({ worst: 19950, best: 20070 })
    expect(await range(trade({ time: '10:05:01', exit_time: '10:05:50', exit_price: 20060 }))).toEqual({ worst: 20000, best: 20060 })
  })
  it('follows a trade past midnight', async () => {
    expect(await range(trade({ time: '23:50:10', exit_time: '00:01:30' }))).toEqual({ worst: 19960, best: 20044 })
  })
  it('says nothing when the prices are missing or don’t fit the trade', async () => {
    expect(await range(trade({ time: '10:25:00', exit_time: '10:45:00' }))).toBeNull()  // ten of its minutes aren't saved
    expect(await range(trade({ entry_price: 20200 }))).toBeNull()                       // never traded there that minute
    expect(await range(trade({ exit_price: 20200 }))).toBeNull()
    expect(await range(trade({ symbol: 'ES' }))).toBeNull()
    expect(await range(trade({ date: '2030-02-07' }))).toBeNull()
  })
  it('puts each answer on its own trade', async () => {
    const list = [trade({ exit_time: null }), trade(), trade({ symbol: 'ES' }), trade({ side: 'short' })]
    const out = withRanges(list, await loadRanges(client(owner), list))
    expect(out.map(t => [t.mae_price, t.mfe_price])).toEqual([[null, null], [19985, 20030], [null, null], [20030, 19985]])
  })
  it('reads the prices only for the owner', async () => {
    expect(await range(trade(), guest)).toBeNull()
    await expect(as(db, null, `select public.trade_ranges('[]')`)).rejects.toThrow(/permission denied/)
  })
})

describe('loadRanges', () => {
  const fake = (answer: { data: unknown; error: unknown }) => {
    const asked: { i: number }[][] = []
    return { asked, client: { rpc: async (_: string, a: { p_trades: { i: number }[] }) => { asked.push(a.p_trades); return answer } } as unknown as SupabaseClient }
  }
  it('asks only about trades with both times and a price to fill in, newest ones first in line', async () => {
    const db = fake({ data: [], error: null })
    await loadRanges(db.client, [trade({ exit_time: null }), trade({ time: null }), trade({ mae_price: 1, mfe_price: 2 }), trade({ exit_price: null }), ...Array.from({ length: MAX_ASKED + 5 }, () => trade())])
    expect(db.asked[0]).toHaveLength(MAX_ASKED)
    expect(db.asked[0].at(-1)!.i).toBe(MAX_ASKED + 8)
  })
  it('is unavailable, not empty, when the lookup fails, and doesn’t ask about nothing', async () => {
    expect(await loadRanges(fake({ data: null, error: { message: 'no such function' } }).client, [trade()])).toBeNull()
    const db = fake({ data: [], error: null })
    expect(await loadRanges(db.client, [trade({ exit_time: null })])).toEqual(new Map())
    expect(db.asked).toEqual([])
  })
  it('keeps a price that was typed in', () => {
    const t = trade({ mfe_price: 20100 })
    expect(withRanges([t], new Map([[t, { worst: 19985, best: 20030 }]]))[0]).toMatchObject({ mae_price: 19985, mfe_price: 20100 })
  })
})

describe('handClosed', () => {
  it('compares what winners made with their best point, after fees', () => {
    const r = handClosed([trade({ mfe_price: 20050 }), trade({ mfe_price: 20015, exit_reason: 'manual close' })])!
    expect(r).toMatchObject({ winners: 2, kept: 76, best: 198 + 58 })
    expect(r.biggest.map(b => [b.best, b.kept, b.left])).toEqual([[198, 38, 160]]) // the other gave back only $20
  })
  it('lists a loser that had been ahead, but not in the winners’ total', () => {
    const r = handClosed([trade({ mfe_price: 20090, exit_price: 19940, gross_pnl: -240, net_pnl: -242 })])!
    expect(r).toMatchObject({ winners: 0, kept: 0, best: 0 })
    expect(r.biggest[0]).toMatchObject({ best: 358, kept: -242, left: 600 })
  })
  it('leaves out stops, targets and trades without prices', () => {
    expect(handClosed([trade({ mfe_price: 20090, exit_reason: 'Take Profit' }), trade({ mfe_price: 20090, exit_reason: null }), trade()])).toBeNull()
  })
})
