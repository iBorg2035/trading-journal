import type { EdgeStat } from '@/lib/edges'

const fmt = (n: number) => `${n >= 0 ? '+' : '-'}$${Math.abs(n).toFixed(2)}`
const color = (n: number) => (n > 0 ? 'var(--green)' : n < 0 ? 'var(--red)' : 'var(--text)')

function Row({ s, baseline }: { s: EdgeStat; baseline?: EdgeStat }) {
  // Edge vs. no-edge: avg P&L per trade difference, only once both sides have trades.
  const diff = baseline && baseline.trades > 0 && s.trades > 0 ? s.avgPnl - baseline.avgPnl : null
  return (
    <tr style={{ borderBottom: '1px solid var(--border)' }}>
      <td className="py-2 pr-4 font-semibold">{s.label}</td>
      <td className="py-2 pr-4">{s.trades}</td>
      <td className="py-2 pr-4">{s.trades ? `${Math.round(s.winRate * 100)}%` : '—'}</td>
      <td className="py-2 pr-4 font-semibold" style={{ color: color(s.netPnl) }}>{s.trades ? fmt(s.netPnl) : '—'}</td>
      <td className="py-2 pr-4" style={{ color: color(s.avgPnl) }}>{s.trades ? fmt(s.avgPnl) : '—'}</td>
      <td className="py-2 pr-4" style={{ color: diff == null ? 'var(--text-muted)' : color(diff) }}>{diff == null ? '—' : fmt(diff)}</td>
    </tr>
  )
}

export default function EdgeResults({ stats }: { stats: { byEdge: EdgeStat[]; baseline: EdgeStat } }) {
  const { byEdge, baseline } = stats
  return (
    <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <h3 className="text-sm font-semibold mb-1">Your Results by Edge</h3>
      <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>
        Closed trades you tagged with an edge in the trade form, compared with your trades that had no edge.
      </p>
      {byEdge.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          No tagged trades yet. When you log a trade, pick the edge it was based on under <span className="font-semibold">Edge</span> in the trade form
          {baseline.trades > 0 ? ` — you have ${baseline.trades} untagged trade${baseline.trades === 1 ? '' : 's'} as the comparison baseline.` : '.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                {['Edge', 'Trades', 'Win rate', 'Net P&L', 'Avg / trade', 'vs. no edge'].map(h => (
                  <th key={h} className="py-2 pr-4 text-left text-xs uppercase tracking-wider font-normal" style={{ color: 'var(--text-muted)' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {byEdge.map(s => <Row key={s.key} s={s} baseline={baseline} />)}
              <Row s={baseline} />
            </tbody>
          </table>
          <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
            A trade tagged with two edges counts toward both. Under ~20 trades per edge, these numbers are mostly noise.
          </p>
        </div>
      )}
    </div>
  )
}
