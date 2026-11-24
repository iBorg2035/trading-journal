import type { BreakdownRow } from '@/lib/breakdown'

const money = (n: number) => `${n >= 0 ? '+' : '-'}$${Math.abs(n).toFixed(2)}`
const th = 'px-4 py-2 text-xs uppercase tracking-wider font-normal'

// Count / win rate / net / average per value, one row each, in the order given.
// `compareTo` (e.g. the average trade overall) adds a "vs avg" column.
export default function BreakdownTable({ title, rows, labelFor, valueHeader = 'Value', compareTo, note }: {
  title: string
  rows: BreakdownRow[]
  labelFor?: (r: BreakdownRow) => string
  valueHeader?: string
  compareTo?: number
  note?: string
}) {
  return (
    <div className="rounded-xl overflow-hidden" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <h3 className="text-sm font-semibold px-6 pt-5 pb-3">{title}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
              <th className={`${th} text-left pl-6`}>{valueHeader}</th>
              <th className={`${th} text-right`}>Trades</th>
              <th className={`${th} text-right`}>Win rate</th>
              <th className={`${th} text-right`}>Net P&L</th>
              <th className={`${th} text-right ${compareTo == null ? 'pr-6' : ''}`}>Avg P&L</th>
              {compareTo != null && <th className={`${th} text-right pr-6`}>Vs avg</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const diff = compareTo != null ? Math.round((r.avgPnl - compareTo) * 100) / 100 : 0
              return (
                <tr key={r.key} style={{ borderBottom: '1px solid var(--border)' }}>
                  <td className="px-4 py-2 pl-6" style={{ color: r.key ? 'var(--text)' : 'var(--text-muted)' }}>{labelFor ? labelFor(r) : r.label}</td>
                  <td className="px-4 py-2 text-right">{r.count}</td>
                  <td className="px-4 py-2 text-right">{r.winRate}%</td>
                  <td className="px-4 py-2 text-right font-semibold" style={{ color: r.netPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{money(r.netPnl)}</td>
                  <td className={`px-4 py-2 text-right ${compareTo == null ? 'pr-6' : ''}`} style={{ color: r.avgPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{money(r.avgPnl)}</td>
                  {compareTo != null && (
                    <td className="px-4 py-2 text-right pr-6" style={{ color: diff > 0 ? 'var(--green)' : diff < 0 ? 'var(--red)' : 'var(--text-muted)' }}>{money(diff)}</td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {note && <p className="text-xs px-6 py-3" style={{ color: 'var(--text-muted)' }}>{note}</p>}
    </div>
  )
}
