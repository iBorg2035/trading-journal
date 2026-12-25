// "What if every trade had a hard stop at your max loss?" for Monthly Review's what-ifs.
// Trimming the big losses alone gives the wrong answer: a stop that tight also closes
// trades that went past it first and then came back. The journal doesn't save how far
// a trade went against you, so the database works it out from the saved 1-minute prices
// (stop_hits, supabase/migrations/20261224000100_stop_hits.sql).

import type { SupabaseClient } from '@supabase/supabase-js'

export interface StopCheck {
  hit: boolean   // the stop would have closed the trade before its own exit
  exact: boolean // false: no exit time is saved, so the trade counts as over the first time
                 // price came back to its exit price. A stop that wasn't hit may have been.
}

export interface StopCheckTrade {
  date: string
  time: string | null
  exit_time: string | null
  symbol: string
  side: string
  entry_price: number
  exit_price: number | null
  entry_qty: number | null
  point_value: number | null
  fees: number | null
  net_pnl: number | null
}

// How many points against the entry it takes for the loss, fees included, to reach
// `maxLoss` dollars. null when the size isn't known (or fees alone reach it).
export function stopDistance(t: Pick<StopCheckTrade, 'entry_qty' | 'point_value' | 'fees'>, maxLoss: number): number | null {
  const perPoint = Number(t.entry_qty) * Number(t.point_value)
  const points = (maxLoss - Number(t.fees ?? 0)) / perPoint
  return perPoint > 0 && points > 0 ? points : null
}

// One answer per trade, in order; null = it can't be checked (no saved prices, or its
// entry doesn't match them). The whole result is null when the check isn't available.
export async function checkStops(supabase: SupabaseClient, trades: StopCheckTrade[], maxLoss: number): Promise<(StopCheck | null)[] | null> {
  // A trade that lost more than the stop allows went through it: no need to look.
  const out: (StopCheck | null)[] = trades.map(t => (Number(t.net_pnl) < -maxLoss ? { hit: true, exact: true } : null))
  const asked = trades.flatMap((t, i) => {
    const stop = stopDistance(t, maxLoss)
    if (out[i] || t.net_pnl == null || !t.time || t.exit_price == null || stop == null) return []
    return [{ i, symbol: t.symbol, side: t.side, date: t.date, time: t.time, exit_time: t.exit_time || null, entry: t.entry_price, exit: t.exit_price, stop }]
  })
  if (asked.length) {
    const { data, error } = await supabase.rpc('stop_hits', { p_trades: asked })
    if (error || !Array.isArray(data)) return null
    for (const r of data as { i: number; hit: boolean | null; exact: boolean }[]) {
      if (r.hit != null) out[r.i] = { hit: r.hit, exact: r.exact }
    }
  }
  return out
}
