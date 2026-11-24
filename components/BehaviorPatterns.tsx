import type { Bucket } from '@/lib/breakdown'
import { REENTRY_MINUTES, LATE_TRADE_NUMBER, type BehaviorStats } from '@/lib/behavior'
import BreakdownTable from '@/components/BreakdownTable'

export const money = (n: number) => `${n >= 0 ? '+' : '-'}$${Math.abs(n).toFixed(2)}`

// One group of trades: its average (or total) P&L, trade count and win rate, and how
// its average compares with `compareTo` (your average trade).
export function BucketTile({ label, bucket, hint, compareTo, show = 'avg' }: {
  label: string
  bucket: Bucket
  hint: string
  compareTo?: number
  show?: 'avg' | 'net'
}) {
  const empty = bucket.count === 0
  const value = show === 'avg' ? bucket.avgPnl : bucket.netPnl
  const diff = compareTo != null ? Math.round((bucket.avgPnl - compareTo) * 100) / 100 : null
  return (
    <div className="rounded-lg p-4" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
      <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{label}</p>
      <p className="text-xl font-semibold" style={{ color: empty ? 'var(--text-muted)' : value >= 0 ? 'var(--green)' : 'var(--red)' }}>
        {empty ? '—' : money(value)}{!empty && <span className="text-xs font-normal" style={{ color: 'var(--text-muted)' }}>{show === 'avg' ? ' / trade' : ' total'}</span>}
      </p>
      <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
        {empty ? 'No trades' : `${bucket.count} trade${bucket.count === 1 ? '' : 's'} · ${bucket.winRate}% win rate`}
      </p>
      {!empty && diff != null && (
        <p className="text-xs mt-0.5" style={{ color: diff > 0 ? 'var(--green)' : diff < 0 ? 'var(--red)' : 'var(--text-muted)' }}>
          {money(diff)} vs your average trade
        </p>
      )}
      <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>{hint}</p>
    </div>
  )
}

export default function BehaviorPatterns({ stats }: { stats: BehaviorStats }) {
  const base = stats.baseline.avgPnl
  return (
    <section className="space-y-4" aria-labelledby="behavior-patterns">
      <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <h3 id="behavior-patterns" className="text-sm font-semibold">Behavior Patterns</h3>
        <p className="text-xs mt-1 mb-4" style={{ color: 'var(--text-muted)' }}>
          How a trade does depending on what happened just before it, worked out from the order of your trades
          (per account, starting fresh each trading day). Your average trade: <span style={{ color: base >= 0 ? 'var(--green)' : 'var(--red)' }}>{money(base)}</span>.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <BucketTile label="After a loss" bucket={stats.afterLoss} compareTo={base} hint="The next trade after a losing one, same day." />
          <BucketTile label={`Re-entry within ${REENTRY_MINUTES} min`} bucket={stats.reentry} compareTo={base} hint={`Opened within ${REENTRY_MINUTES} minutes of a loss closing: the classic revenge trade.`} />
          <BucketTile label="After 2+ losses in a row" bucket={stats.afterLossStreak} compareTo={base} hint="Trading on through a losing streak (tilt)." />
          <BucketTile label={`${LATE_TRADE_NUMBER}th+ trade of the day`} bucket={stats.lateTrades} compareTo={base} hint="Trades late in a busy day (overtrading)." />
        </div>
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <BreakdownTable title="Next Trade After…" valueHeader="Before this trade" rows={stats.afterOutcome} compareTo={base} />
        <BreakdownTable title="By Trade Number of the Day" valueHeader="Trade" rows={stats.byTradeNumber} compareTo={base} />
      </div>
    </section>
  )
}
