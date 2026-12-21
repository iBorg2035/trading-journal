import type { PretradeCheck } from './types'

// A checklist counts only if at least one box is ticked. The trade form fills the
// list in unticked on every trade it opens and used to save it as-is, so an
// all-unticked snapshot means nobody used the checklist, not that every check was
// skipped (by 2026-12-20, 20 trades had one and not a single box was ticked).
export function isRecorded(snapshot: PretradeCheck[] | null | undefined): snapshot is PretradeCheck[] {
  return Array.isArray(snapshot) && snapshot.some(c => c.checked)
}

// What the trade form saves: the checklist if any box is ticked, otherwise nothing.
export function pretradeToSave(items: PretradeCheck[]): PretradeCheck[] | null {
  return isRecorded(items) ? items : null
}

export interface PretradeBucket { trades: number; wins: number; winRate: number; netPnl: number; avgPnl: number }
export interface PretradeStats {
  recorded: number
  passedAll: PretradeBucket
  missedSome: PretradeBucket
  perCheck: { name: string; missed: number; missedAvgPnl: number | null }[]
}

function bucket(pnls: number[]): PretradeBucket {
  const net = pnls.reduce((s, p) => s + p, 0)
  const wins = pnls.filter(p => p > 0).length
  return {
    trades: pnls.length, wins,
    winRate: pnls.length ? wins / pnls.length : 0,
    netPnl: Math.round(net * 100) / 100,
    avgPnl: pnls.length ? Math.round((net / pnls.length) * 100) / 100 : 0,
  }
}

// Closed trades with a recorded checklist (at least one box ticked): every box
// ticked vs. at least one missed, plus which checks get skipped most and what
// skipping them costs.
export function computePretradeStats(trades: { pretrade: PretradeCheck[] | null; net_pnl: number | null }[]): PretradeStats {
  const passed: number[] = []
  const missed: number[] = []
  const byCheck = new Map<string, number[]>()
  for (const t of trades) {
    if (t.net_pnl == null || !isRecorded(t.pretrade)) continue
    const skipped = t.pretrade.filter(c => !c.checked)
    ;(skipped.length === 0 ? passed : missed).push(t.net_pnl)
    for (const c of skipped) byCheck.set(c.name, [...(byCheck.get(c.name) ?? []), t.net_pnl])
  }
  return {
    recorded: passed.length + missed.length,
    passedAll: bucket(passed),
    missedSome: bucket(missed),
    perCheck: [...byCheck.entries()]
      .map(([name, p]) => ({ name, missed: p.length, missedAvgPnl: bucket(p).avgPnl }))
      .sort((a, b) => b.missed - a.missed),
  }
}
