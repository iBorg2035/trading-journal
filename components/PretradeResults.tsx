import Link from 'next/link'
import type { PretradeBucket, PretradeStats } from '@/lib/pretrade'

const fmt = (n: number) => `${n >= 0 ? '+' : '-'}$${Math.abs(n).toFixed(2)}`
const color = (n: number) => (n > 0 ? 'var(--green)' : n < 0 ? 'var(--red)' : 'var(--text)')

function Box({ title, b }: { title: string; b: PretradeBucket }) {
  return (
    <div className="rounded-lg p-4" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
      <p className="text-xs uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>{title}</p>
      {b.trades === 0 ? <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No trades yet</p> : (
        <>
          <p className="text-2xl font-semibold" style={{ color: color(b.avgPnl) }}>{fmt(b.avgPnl)}<span className="text-xs font-normal ml-1" style={{ color: 'var(--text-muted)' }}>/ trade</span></p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{b.trades} trades · {Math.round(b.winRate * 100)}% win rate · {fmt(b.netPnl)} total</p>
        </>
      )}
    </div>
  )
}

export default function PretradeResults({ stats }: { stats: PretradeStats }) {
  return (
    <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <div className="flex items-baseline justify-between mb-4">
        <h3 className="text-sm font-semibold">Pre-trade Checklist</h3>
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{stats.recorded} trades with a checklist</span>
      </div>
      {stats.recorded === 0 ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Add checks on the <Link href="/plan" className="underline" style={{ color: 'var(--green)' }}>Trading Plan</Link> page, then tick them in the trade form when you log trades.
        </p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Box title="Passed every check" b={stats.passedAll} />
            <Box title="Missed at least one" b={stats.missedSome} />
          </div>
          {stats.perCheck.length > 0 && (
            <div className="text-sm space-y-1">
              <p className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Most-skipped checks</p>
              {stats.perCheck.slice(0, 5).map(c => (
                <p key={c.name}>
                  {c.name} <span style={{ color: 'var(--text-muted)' }}>— skipped {c.missed}×, avg</span>{' '}
                  <span style={{ color: color(c.missedAvgPnl ?? 0) }}>{fmt(c.missedAvgPnl ?? 0)}</span>
                  <span style={{ color: 'var(--text-muted)' }}> when skipped</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
