import { Lightbulb, TrendingDown, TrendingUp } from 'lucide-react'
import type { Insight } from '@/lib/insights'

// Coach insights (lib/insights): each one says what happened, with the numbers, and
// one thing to try. Pure render — callers compute the list from the trades they show.
export default function InsightsCard({ insights, title = 'Coach insights', subtitle, empty, children }: {
  insights: Insight[]
  title?: string
  subtitle?: string
  empty?: string
  children?: React.ReactNode // extra content under the list (e.g. the AI coach)
}) {
  return (
    <section className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <div className="flex items-start gap-2 mb-4">
        <Lightbulb size={16} className="mt-0.5 shrink-0" style={{ color: 'var(--yellow)' }} />
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          {subtitle && <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{subtitle}</p>}
        </div>
      </div>
      {insights.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          {empty ?? 'Nothing stands out yet — insights appear once there are enough trades to spot a pattern.'}
        </p>
      ) : (
        <ul className="space-y-4">
          {insights.map(i => {
            const Icon = i.tone === 'good' ? TrendingUp : TrendingDown
            const color = i.tone === 'good' ? 'var(--green)' : 'var(--red)'
            return (
              <li key={i.id} className="flex gap-3">
                <Icon size={16} className="mt-0.5 shrink-0" style={{ color }} aria-hidden />
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{i.title}</p>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{i.detail}</p>
                  {i.action && <p className="text-xs mt-1" style={{ color }}>Try: {i.action}</p>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {children}
    </section>
  )
}
