// How far each trade went for and against you before it closed ("best" and "worst" price,
// a.k.a. MFE and MAE). Nobody types these in, so the database works them out from the saved
// 1-minute prices (trade_ranges, supabase/migrations/20261227000200_trade_ranges.sql).
// Saved trades never change: the answer is only added to the trades a page shows.

import type { SupabaseClient } from '@supabase/supabase-js'
import { mfeDollars, type ExecutionTrade } from './risk'

export interface RangeTrade {
  date: string
  time: string | null
  exit_time: string | null
  symbol: string
  side: string
  entry_price: number
  exit_price: number | null
  mae_price: number | null
  mfe_price: number | null
}
export interface TradeRange { worst: number; best: number }

// Each trading day looked at costs the database a few milliseconds, so only the newest
// trades are asked about.
export const MAX_ASKED = 500

// The trades (given oldest first) whose worst and best price could be worked out. Without an
// exact entry and exit time there's no telling which prices belong to a trade. null = the
// lookup isn't available.
export async function loadRanges<T extends RangeTrade>(supabase: SupabaseClient, trades: T[]): Promise<Map<T, TradeRange> | null> {
  const asked = trades.flatMap((t, i) => (
    !t.time || !t.exit_time || t.exit_price == null || (t.mae_price != null && t.mfe_price != null) ? []
      : [{ i, symbol: t.symbol, side: t.side, date: t.date, time: t.time, exit_time: t.exit_time, entry: t.entry_price, exit: t.exit_price }]
  )).slice(-MAX_ASKED)
  if (asked.length === 0) return new Map()
  const { data, error } = await supabase.rpc('trade_ranges', { p_trades: asked })
  if (error || !Array.isArray(data)) return null
  return new Map((data as ({ i: number } & TradeRange)[]).map(r => [trades[r.i], { worst: Number(r.worst), best: Number(r.best) }]))
}

// The trades with those prices filled in. One that was typed in wins.
export function withRanges<T extends RangeTrade>(trades: T[], ranges: Map<T, TradeRange> | null): T[] {
  if (!ranges?.size) return trades
  return trades.map(t => {
    const r = ranges.get(t)
    return r ? { ...t, mae_price: t.mae_price ?? r.worst, mfe_price: t.mfe_price ?? r.best } : t
  })
}

export interface GiveBack<T> { trade: T; best: number; kept: number; left: number } // $ after fees
export interface HandClosed<T> {
  winners: number      // winners you closed yourself, before the target
  kept: number         // what they made
  best: number         // what they were up at their best
  biggest: GiveBack<T>[] // any trade closed by hand, winner or not, that gave back the most
}

// Trades closed by hand: what they were up at their best against what was kept. Trades
// closed by their stop or target aren't here, since that exit was decided at the start.
export const WORTH_SHOWING = 100 // $ given back
export function handClosed<T extends ExecutionTrade & { exit_reason?: string | null }>(trades: T[], show = 5): HandClosed<T> | null {
  const all: GiveBack<T>[] = []
  for (const t of trades) {
    const up = mfeDollars(t)
    if (up == null || !/^manual/i.test(t.exit_reason?.trim() ?? '')) continue
    const kept = Number(t.net_pnl ?? 0)
    const best = Math.max(up - Number(t.fees ?? 0), kept)
    all.push({ trade: t, best, kept, left: best - kept })
  }
  if (all.length === 0) return null
  const winners = all.filter(g => g.kept > 0)
  const sum = (k: 'best' | 'kept') => winners.reduce((s, g) => s + g[k], 0)
  return {
    winners: winners.length, kept: sum('kept'), best: sum('best'),
    biggest: all.filter(g => g.left >= WORTH_SHOWING).sort((a, b) => b.left - a.left).slice(0, show),
  }
}
