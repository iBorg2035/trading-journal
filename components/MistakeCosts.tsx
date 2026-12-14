import { usd } from '@/lib/format'
import type { MistakeStats } from '@/lib/mistakes'
import BreakdownTable from '@/components/BreakdownTable'
import { BucketTile, money } from '@/components/BehaviorPatterns'

// What your tagged mistakes cost, from each trade's Review section (Trade form).
export default function MistakeCosts({ stats }: { stats: MistakeStats }) {
  const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
  if (stats.reviewed === 0) {
    return (
      <div className="rounded-xl p-6" style={card}>
        <h3 className="text-sm font-semibold mb-1">Mistakes &amp; Plan</h3>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Open a trade and fill in its Review section (mistakes, followed your plan, reviewed) to see what each mistake costs you.
        </p>
      </div>
    )
  }
  const { withMistakes: m, clean: c } = stats
  const gap = m.count > 0 && c.count > 0 ? Math.round((c.avgPnl - m.avgPnl) * 100) / 100 : null
  return (
    <section className="space-y-4" aria-labelledby="mistake-costs">
      <div className="rounded-xl p-6" style={card}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="mistake-costs" className="text-sm font-semibold">Mistakes &amp; Plan</h3>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{stats.reviewed} of {stats.total} trades reviewed</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-4">
          <BucketTile label="Trades with mistakes" bucket={m} show="net" hint="Any mistake tagged." />
          <BucketTile label="Clean trades" bucket={c} show="net" hint="Reviewed, no mistakes, plan not broken." />
          <BucketTile label="Followed plan" bucket={stats.followed} hint="Answered Yes to “Followed your plan?”" />
          <BucketTile label="Broke plan" bucket={stats.broke} hint="Answered No to “Followed your plan?”" />
        </div>
        {gap != null && (
          <p className="text-sm mt-4">
            Trades with a mistake averaged <span style={{ color: m.avgPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{money(m.avgPnl)}</span>,
            clean trades <span style={{ color: c.avgPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{money(c.avgPnl)}</span>
            {gap > 0 ? <>: mistakes cost you about <span style={{ color: 'var(--red)' }}>{usd(gap)}</span> a trade.</> : '.'}
          </p>
        )}
      </div>
      {stats.byMistake.length > 0 && (
        <BreakdownTable title="Cost by Mistake" valueHeader="Mistake" rows={stats.byMistake}
          note="Most expensive first. A trade tagged with two mistakes counts under both." />
      )}
    </section>
  )
}
