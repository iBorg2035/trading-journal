import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import { ClipboardCheck } from 'lucide-react'

export default async function ReviewPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: trades } = await supabase
    .from('trades')
    .select('emotion, strategy, net_pnl, asset_type')
    .eq('user_id', user!.id)
    .limit(5000)

  if (!trades || trades.length === 0) {
    return (
      <>
        <Header title="Review" />
        <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
          <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <ClipboardCheck size={28} style={{ color: 'var(--green)' }} />
          </div>
          <h2 className="text-xl font-semibold mb-2">No data yet</h2>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Add trades with emotion and strategy data to see your review.</p>
        </div>
      </>
    )
  }

  // P&L by emotion
  const byEmotion: Record<string, { pnl: number; count: number }> = {}
  const byStrategy: Record<string, { pnl: number; count: number }> = {}
  for (const t of trades) {
    if (t.emotion) {
      if (!byEmotion[t.emotion]) byEmotion[t.emotion] = { pnl: 0, count: 0 }
      byEmotion[t.emotion].pnl += t.net_pnl ?? 0
      byEmotion[t.emotion].count++
    }
    if (t.strategy) {
      if (!byStrategy[t.strategy]) byStrategy[t.strategy] = { pnl: 0, count: 0 }
      byStrategy[t.strategy].pnl += t.net_pnl ?? 0
      byStrategy[t.strategy].count++
    }
  }

  const fmt = (n: number) => `${n >= 0 ? '+' : ''}$${n.toFixed(2)}`
  const EMOTION_LABELS: Record<string, string> = { great: '😄', good: '🙂', neutral: '😐', bad: '😔', terrible: '😣' }

  return (
    <>
      <Header title="Review" />
      <div className="flex-1 overflow-y-auto p-8 space-y-6">
        {Object.keys(byEmotion).length > 0 && (
          <div className="rounded-xl overflow-hidden" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
              <h3 className="font-semibold text-sm">P&L by Emotion</h3>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                  {['Emotion', 'Trades', 'Net P&L', 'Avg P&L'].map(h => (
                    <th key={h} className="px-6 py-3 text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(byEmotion).map(([e, v]) => (
                  <tr key={e} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td className="px-6 py-3">{EMOTION_LABELS[e] ?? e} <span className="capitalize ml-1" style={{ color: 'var(--text-muted)' }}>{e}</span></td>
                    <td className="px-6 py-3">{v.count}</td>
                    <td className="px-6 py-3 font-semibold" style={{ color: v.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(v.pnl)}</td>
                    <td className="px-6 py-3" style={{ color: 'var(--text-muted)' }}>{fmt(v.pnl / v.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {Object.keys(byStrategy).length > 0 && (
          <div className="rounded-xl overflow-hidden" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
              <h3 className="font-semibold text-sm">P&L by Strategy</h3>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                  {['Strategy', 'Trades', 'Net P&L', 'Avg P&L'].map(h => (
                    <th key={h} className="px-6 py-3 text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(byStrategy).map(([s, v]) => (
                  <tr key={s} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td className="px-6 py-3 font-semibold">{s}</td>
                    <td className="px-6 py-3">{v.count}</td>
                    <td className="px-6 py-3 font-semibold" style={{ color: v.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(v.pnl)}</td>
                    <td className="px-6 py-3" style={{ color: 'var(--text-muted)' }}>{fmt(v.pnl / v.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
