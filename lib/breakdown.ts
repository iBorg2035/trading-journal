// Per-value P&L breakdown (exit reason, playbook, emotion, ...). Pure, for Analytics.

export interface BreakdownRow {
  key: string        // normalised grouping key ('' = no value)
  label: string      // display text: first spelling seen, or NONE_LABEL
  count: number
  wins: number
  winRate: number    // 0..100, one decimal
  netPnl: number
  avgPnl: number
}

export const NONE_LABEL = '(none)'

// Group key: trimmed, inner whitespace collapsed, lower-cased — so "Target hit",
// "target  hit " and "TARGET HIT" land in one row.
export function normaliseKey(v: string | null | undefined): string {
  return (v ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
}

const r2 = (n: number) => Math.round(n * 100) / 100

// Count / wins / win rate / net / average for a list of P&Ls — the same numbers a
// BreakdownRow carries, for groupings breakdownBy can't express (sequences, mistakes).
export interface Bucket {
  count: number
  wins: number
  winRate: number    // 0..100, one decimal
  netPnl: number
  avgPnl: number
}

export function summarize(pnls: number[]): Bucket {
  const count = pnls.length
  const wins = pnls.filter(p => p > 0).length
  const net = pnls.reduce((s, p) => s + p, 0)
  return {
    count, wins,
    winRate: count ? Math.round((wins / count) * 1000) / 10 : 0,
    netPnl: r2(net),
    avgPnl: count ? r2(net / count) : 0,
  }
}

// One row per distinct value of `get(trade)`, sorted by net P&L (best first). Trades
// with no value go in a NONE_LABEL row. A win is net P&L > 0 (same as everywhere else).
export function breakdownBy<T extends { net_pnl: number | null }>(trades: T[], get: (t: T) => string | null | undefined): BreakdownRow[] {
  const map = new Map<string, { label: string; count: number; wins: number; pnl: number }>()
  for (const t of trades) {
    const raw = get(t)
    const key = normaliseKey(raw)
    let row = map.get(key)
    if (!row) {
      row = { label: key ? (raw ?? '').trim().replace(/\s+/g, ' ') : NONE_LABEL, count: 0, wins: 0, pnl: 0 }
      map.set(key, row)
    }
    const pnl = t.net_pnl ?? 0
    row.count++
    row.pnl += pnl
    if (pnl > 0) row.wins++
  }
  return [...map.entries()]
    .map(([key, d]) => ({
      key, label: d.label, count: d.count, wins: d.wins,
      winRate: Math.round((d.wins / d.count) * 1000) / 10,
      netPnl: r2(d.pnl),
      avgPnl: r2(d.pnl / d.count),
    }))
    .sort((a, b) => b.netPnl - a.netPnl || a.label.localeCompare(b.label))
}
