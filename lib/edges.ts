// Edges a trade can be tagged with. Keys match edge_signals.tool so a tag lines up
// with the scanner's reports; ATR, VIX and the daily summary are context, not
// setups you take a trade on, so they aren't taggable. The last two are the Dashboard's
// trade plan (lib/tradePlan.ts), not scanner tools.
export const EDGES: { key: string; label: string }[] = [
  { key: 'weekend_gap', label: 'Weekend Gap' },
  { key: 'overnight_gap', label: 'Overnight Gap' },
  { key: 'opening_range', label: 'Opening Range' },
  { key: 'monday_fade', label: 'Monday High Fade' },
  { key: 'range_extension', label: 'Monday Range Ext.' },
  { key: 'tuesday_signal', label: 'Tuesday Signal' },
  { key: 'red_green_reversal', label: 'Red→Green Reversal' },
  { key: 'monthly_seasonality', label: 'Seasonality' },
  { key: 'big_move_1030', label: 'Big move 10:30' },
  { key: 'pdh_dip', label: 'Dip under PDH' },
]

export const edgeLabel = (key: string) => EDGES.find(e => e.key === key)?.label ?? key.replace(/_/g, ' ')

export interface EdgeStat {
  key: string // edge key, or '' for trades with no edge tagged
  label: string
  trades: number
  wins: number
  winRate: number
  netPnl: number
  avgPnl: number
}

// Closed trades grouped by edge. A trade tagged with two edges counts toward both;
// untagged trades form the "No edge" baseline every edge is compared against.
export function computeEdgeStats(trades: { edges: string[] | null; net_pnl: number | null }[]): { byEdge: EdgeStat[]; baseline: EdgeStat } {
  const groups = new Map<string, number[]>()
  const baseline: number[] = []
  for (const t of trades) {
    if (t.net_pnl == null) continue // open position
    const tags = t.edges ?? []
    if (tags.length === 0) baseline.push(t.net_pnl)
    for (const k of new Set(tags)) groups.set(k, [...(groups.get(k) ?? []), t.net_pnl])
  }
  const stat = (key: string, label: string, pnls: number[]): EdgeStat => {
    const net = pnls.reduce((s, p) => s + p, 0)
    const wins = pnls.filter(p => p > 0).length
    return {
      key, label, trades: pnls.length, wins,
      winRate: pnls.length ? wins / pnls.length : 0,
      netPnl: Math.round(net * 100) / 100,
      avgPnl: pnls.length ? Math.round((net / pnls.length) * 100) / 100 : 0,
    }
  }
  const byEdge = [...groups.entries()]
    .map(([k, p]) => stat(k, edgeLabel(k), p))
    .sort((a, b) => b.netPnl - a.netPnl)
  return { byEdge, baseline: stat('', 'No edge', baseline) }
}
