import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkStops, stopDistance, type StopCheckTrade } from '@/lib/stopCheck'

const trade = (over: Partial<StopCheckTrade> = {}): StopCheckTrade => ({
  date: '2026-12-02', time: '10:05:12', exit_time: '10:31:40', symbol: 'MNQ', side: 'long',
  entry_price: 27500, exit_price: 27540, entry_qty: 2, point_value: 2, fees: 2.08, net_pnl: 157.92, ...over,
})

// A stand-in for the database: records what it was asked and gives a fixed answer.
function fake(answer: unknown, error: unknown = null) {
  const asked: { name: string; trades: Record<string, unknown>[] }[] = []
  const client = { rpc: async (name: string, args: { p_trades: Record<string, unknown>[] }) => { asked.push({ name, trades: args.p_trades }); return { data: answer, error } } }
  return { asked, client: client as unknown as SupabaseClient }
}

describe('stopDistance', () => {
  it('is the points against you at which the loss, fees included, reaches the max', () => {
    expect(stopDistance(trade(), 185)).toBeCloseTo(45.73, 10)               // (185 - 2.08) / $4 a point
    expect(stopDistance(trade({ entry_qty: 1, fees: 1.04 }), 185)).toBeCloseTo(91.98, 10)
    expect(stopDistance(trade({ fees: null }), 185)).toBe(46.25)
  })
  it('is unknown without a size, or when fees alone reach the max', () => {
    expect(stopDistance(trade({ entry_qty: null }), 185)).toBeNull()
    expect(stopDistance(trade({ point_value: 0 }), 185)).toBeNull()
    expect(stopDistance(trade({ fees: 200 }), 185)).toBeNull()
  })
})

describe('checkStops', () => {
  it('asks only about trades that need prices, and puts each answer back on its trade', async () => {
    const db = fake([{ i: 0, hit: false, exact: true }, { i: 2, hit: true, exact: false }, { i: 3, hit: null, exact: false }])
    const out = await checkStops(db.client, [
      trade(),
      trade({ net_pnl: -240 }),                 // already lost more: the stop was hit
      trade({ exit_time: null }),
      trade({ date: '2026-12-24' }),            // no prices yet
      trade({ net_pnl: null, exit_price: null }), // still open
    ], 185)
    expect(out).toEqual([{ hit: false, exact: true }, { hit: true, exact: true }, { hit: true, exact: false }, null, null])
    expect(db.asked).toHaveLength(1)
    expect(db.asked[0].name).toBe('stop_hits')
    expect(db.asked[0].trades.map(t => t.i)).toEqual([0, 2, 3])
    expect(db.asked[0].trades[1]).toMatchObject({ symbol: 'MNQ', side: 'long', date: '2026-12-02', time: '10:05:12', exit_time: null, entry: 27500, exit: 27540 })
  })

  it('gives no answer at all when the lookup fails, rather than a partial one', async () => {
    expect(await checkStops(fake(null, { message: 'function stop_hits does not exist' }).client, [trade()], 185)).toBeNull()
  })

  it('skips the lookup when there is nothing to look up', async () => {
    const db = fake([])
    expect(await checkStops(db.client, [trade({ net_pnl: -500 })], 185)).toEqual([{ hit: true, exact: true }])
    expect(await checkStops(db.client, [], 185)).toEqual([])
    expect(db.asked).toHaveLength(0)
  })
})
