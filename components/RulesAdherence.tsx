import { signedUsd } from '@/lib/format'
import Link from 'next/link'
import type { AdherenceBucket, AdherenceStats } from '@/lib/adherence'

const fmt = signedUsd
const pnlColor = (n: number | null) => (n == null ? 'var(--text-muted)' : n >= 0 ? 'var(--green)' : 'var(--red)')
const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }

function BucketCard({ title, b }: { title: string; b: AdherenceBucket }) {
  return (
    <div className="rounded-lg p-4" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
      <p className="text-xs uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>{title}</p>
      {b.days === 0 ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No days yet</p>
      ) : (
        <>
          <p className="text-2xl font-semibold" style={{ color: pnlColor(b.avgPnl) }}>{fmt(b.avgPnl ?? 0)}<span className="text-xs font-normal ml-1" style={{ color: 'var(--text-muted)' }}>/ day</span></p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
            {b.days} day{b.days === 1 ? '' : 's'} · {fmt(b.pnl)} total · {b.greenDays}/{b.days} green
          </p>
        </>
      )}
    </div>
  )
}

export default function RulesAdherence({ stats, hasRules }: { stats: AdherenceStats; hasRules: boolean }) {
  return (
    <div className="rounded-xl p-6" style={cardStyle}>
      <div className="flex items-baseline justify-between mb-4">
        <h3 className="text-sm font-semibold">Rules Adherence</h3>
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {stats.daysWithChecklist} day{stats.daysWithChecklist === 1 ? '' : 's'} with a checklist
          {stats.daysWithChecklist > 0 && ` · ${stats.daysWithTrades} with trades`}
        </span>
      </div>

      {stats.daysWithChecklist === 0 ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          {hasRules ? 'Tick your rules in the ' : 'Add your trading rules in the '}
          <Link href="/journal" className="underline" style={{ color: 'var(--accent)' }}>Journal</Link>
          {hasRules ? ' and save the entry each day' : ', then tick them off each day'} to see whether following them pays.
        </p>
      ) : stats.daysWithTrades === 0 ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          None of your saved checklists is on a day with closed trades in this view, so there&apos;s no P&amp;L to compare yet.
          Save the <Link href="/journal" className="underline" style={{ color: 'var(--accent)' }}>Journal</Link> checklist on days you trade.
        </p>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <BucketCard title="Followed every rule" b={stats.allFollowed} />
            <BucketCard title="Broke at least one rule" b={stats.someBroken} />
          </div>

          {stats.perRule.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)' }}>
                    {['Rule', 'Followed', 'Avg day when followed', 'Avg day when broken'].map(h => (
                      <th key={h} className="py-2 pr-4 text-left text-xs uppercase tracking-wider font-normal" style={{ color: 'var(--text-muted)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {stats.perRule.map(r => (
                    <tr key={r.ruleId} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="py-2 pr-4">{r.name}</td>
                      <td className="py-2 pr-4" style={{ color: (r.followedPct ?? 0) >= 0.8 ? 'var(--green)' : (r.followedPct ?? 0) >= 0.5 ? 'var(--yellow)' : 'var(--red)' }}>
                        {r.followedPct == null ? '—' : `${Math.round(r.followedPct * 100)}%`}
                        <span className="text-xs ml-1" style={{ color: 'var(--text-muted)' }}>of {r.recordedDays}d</span>
                      </td>
                      <td className="py-2 pr-4" style={{ color: pnlColor(r.followed.avgPnl) }}>
                        {r.followed.avgPnl == null ? '—' : fmt(r.followed.avgPnl)}
                        {r.followed.days > 0 && <span className="text-xs ml-1" style={{ color: 'var(--text-muted)' }}>({r.followed.days}d)</span>}
                      </td>
                      <td className="py-2 pr-4" style={{ color: pnlColor(r.broken.avgPnl) }}>
                        {r.broken.avgPnl == null ? '—' : fmt(r.broken.avgPnl)}
                        {r.broken.days > 0 && <span className="text-xs ml-1" style={{ color: 'var(--text-muted)' }}>({r.broken.days}d)</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Day P&amp;L counts closed trades on days with a saved checklist. Small samples swing a lot — read this after a few weeks.
          </p>
        </div>
      )}
    </div>
  )
}
