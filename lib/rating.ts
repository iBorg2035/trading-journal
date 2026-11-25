// Trade rating: 1–5 stars for how well a trade was EXECUTED (plan, entry, management),
// not for its result — so Analytics can show whether good execution actually pays.
// The column comes from supabase/migrations/20261124200000_trade_rating_and_goals.sql;
// until it runs it's absent, so it's optional everywhere.

import { summarize, type BreakdownRow } from './breakdown'

export const RATING_MIGRATION = 'supabase/migrations/20261124200000_trade_rating_and_goals.sql'

export const RATING_HINTS: Record<number, string> = {
  1: 'Poor — broke my plan',
  2: 'Below par',
  3: 'OK',
  4: 'Good',
  5: 'A+ — textbook',
}

export const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n)

// A valid rating, or null ("4" and 4.0 are fine; 0, 6, 3.5 and junk are not).
export function parseRating(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null
}

// One row per star level that has trades (5 first), for "P&L by Rating".
export function ratingBreakdown(trades: { rating?: number | null; net_pnl: number | null }[]): BreakdownRow[] {
  const by = new Map<number, number[]>()
  for (const t of trades) {
    const r = parseRating(t.rating)
    if (r == null || t.net_pnl == null) continue
    by.set(r, [...(by.get(r) ?? []), t.net_pnl])
  }
  return [5, 4, 3, 2, 1]
    .filter(r => by.has(r))
    .map(r => ({ key: String(r), label: `${stars(r)} ${RATING_HINTS[r]}`, ...summarize(by.get(r)!) }))
}
