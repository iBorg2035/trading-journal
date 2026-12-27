'use client'

import { useId, useMemo, useState } from 'react'
import { Target, Pencil } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { goalProgress, parseGoalAmount, GOALS_MIGRATION, type Goal, type GoalPeriod, type GoalProgress } from '@/lib/goals'

const SIGNED_OUT = "You've been signed out. Sign in again, then retry."
const PERIODS: GoalPeriod[] = ['week', 'month']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const money = (n: number) => `$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${money(n)}`
const shortDate = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)} ${Number(iso.slice(8, 10))}`

function periodTitle(p: GoalProgress) {
  return p.period === 'week' ? `This week · ${shortDate(p.from)} – ${shortDate(p.to)}` : `${MONTHS[Number(p.from.slice(5, 7)) - 1]} ${p.from.slice(0, 4)}`
}

function statusText(p: GoalProgress): { text: string; color: string } {
  const unit = p.period === 'week' ? 'week' : 'month'
  switch (p.status) {
    case 'limit_hit': return { text: `Max loss hit — stop trading for the ${unit}.`, color: 'var(--red)' }
    case 'reached': return { text: `Target reached${p.pnl > p.target! ? ` with ${money(p.pnl - p.target!)} to spare` : ''}.`, color: 'var(--green)' }
    case 'on_pace': return { text: `On pace — ${money(p.target! - p.pnl)} to go.`, color: 'var(--green)' }
    case 'behind': return { text: `${money(p.pace! - p.pnl)} behind pace — ${money(p.target! - p.pnl)} to go.`, color: 'var(--yellow)' }
    default: return { text: p.lossLimit != null ? `${money(Math.max(0, p.lossLimit + Math.min(p.pnl, 0)))} of the max loss left.` : '', color: 'var(--text-muted)' }
  }
}

function GoalRow({ p }: { p: GoalProgress }) {
  const st = statusText(p)
  const fill = p.target != null ? Math.max(0, Math.min(1, p.pnl / p.target)) : 0
  const paceAt = p.target != null && p.pace != null ? Math.max(0, Math.min(1, p.pace / p.target)) : null
  const lossUsed = p.limitUsedPct != null ? Math.min(1, p.limitUsedPct) : 0
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{periodTitle(p)}</p>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Trading day {Math.min(p.daysSoFar, p.daysTotal)} of {p.daysTotal}</p>
      </div>
      <p className="text-lg font-semibold">
        <span style={{ color: p.pnl > 0 ? 'var(--green)' : p.pnl < 0 ? 'var(--red)' : 'var(--text)' }}>{signed(p.pnl)}</span>
        {p.target != null && <span className="text-sm font-normal" style={{ color: 'var(--text-muted)' }}> of {money(p.target)} target</span>}
      </p>
      {p.target != null && (
        <div className="relative h-2 rounded-full" style={{ background: 'var(--bg)' }}
          role="progressbar" aria-label={`${p.period === 'week' ? 'Weekly' : 'Monthly'} profit target`}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fill * 100)}>
          <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${fill * 100}%`, background: 'var(--green)' }} />
          {paceAt != null && p.status !== 'reached' && (
            <div className="absolute -top-1 -bottom-1 w-0.5" title={`Pace for today: ${signed(p.pace!)}`}
              style={{ left: `calc(${paceAt * 100}% - 1px)`, background: 'var(--text-muted)' }} />
          )}
        </div>
      )}
      {p.lossLimit != null && p.pnl < 0 && (
        <div className="relative h-1.5 rounded-full" style={{ background: 'var(--bg)' }}
          role="progressbar" aria-label="Max loss used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(lossUsed * 100)}>
          <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${lossUsed * 100}%`, background: 'var(--red)' }} />
        </div>
      )}
      <p className="text-xs" style={{ color: st.color }}>
        {st.text}
        {p.lossLimit != null && p.status !== 'limit_hit' && p.status !== 'no_target' && (
          <span style={{ color: 'var(--text-muted)' }}> Max loss {money(p.lossLimit)}.</span>
        )}
      </p>
    </div>
  )
}

type Draft = Record<GoalPeriod, { target: string; loss: string }>
const toDraft = (g: Partial<Record<GoalPeriod, Goal>>): Draft => ({
  week: { target: g.week?.profit_target != null ? String(g.week.profit_target) : '', loss: g.week?.loss_limit != null ? String(g.week.loss_limit) : '' },
  month: { target: g.month?.profit_target != null ? String(g.month.profit_target) : '', loss: g.month?.loss_limit != null ? String(g.month.loss_limit) : '' },
})

// Weekly and monthly P&L goals for the account view selected in the sidebar (each
// view keeps its own: an eval's goal isn't the same as all accounts added up).
// `today` comes from the server (ET trading day), so the render is hydration-safe.
export default function GoalsCard({ userId, scope, scopeLabel, initialGoals, trades, today, unavailable }: {
  userId: string
  scope: string
  scopeLabel: string
  initialGoals: Partial<Record<GoalPeriod, Goal>>
  trades: { date: string; time: string | null; net_pnl: number | null }[]
  today: string
  unavailable?: boolean
}) {
  const supabase = useMemo(() => createClient(), [])
  const [goals, setGoals] = useState(initialGoals)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Draft>(() => toDraft(initialGoals))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const id = useId()

  const progress = useMemo(
    () => PERIODS.flatMap(p => (goals[p] ? [goalProgress(trades, goals[p]!, today)] : [])),
    [goals, trades, today],
  )

  async function save() {
    if (saving) return
    const parsed = PERIODS.map(p => ({ p, target: parseGoalAmount(draft[p].target), loss: parseGoalAmount(draft[p].loss) }))
    if (parsed.some(x => x.target === 'invalid' || x.loss === 'invalid')) {
      setError('Goals are dollar amounts above zero — or leave a box empty for no goal.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const next: Partial<Record<GoalPeriod, Goal>> = {}
      for (const { p, target, loss } of parsed as { p: GoalPeriod; target: number | null; loss: number | null }[]) {
        if (target == null && loss == null) {
          if (goals[p]) {
            const { data, error: err } = await supabase.from('trading_goals').delete().eq('user_id', userId).eq('scope', scope).eq('period', p).select('id')
            if (err) throw err
            // RLS turns a signed-out delete into "0 rows", not an error.
            if ((data ?? []).length === 0) {
              const { data: { session } } = await supabase.auth.getSession()
              if (!session) throw new Error(SIGNED_OUT)
            }
          }
          continue
        }
        const { error: err } = await supabase.from('trading_goals').upsert(
          { user_id: userId, scope, period: p, profit_target: target, loss_limit: loss, updated_at: new Date().toISOString() },
          { onConflict: 'user_id,scope,period' },
        )
        if (err) {
          const { data: { session } } = await supabase.auth.getSession()
          throw session ? err : new Error(SIGNED_OUT)
        }
        next[p] = { period: p, profit_target: target, loss_limit: loss }
      }
      setGoals(next)
      setDraft(toDraft(next))
      setEditing(false)
    } catch (e) {
      setError((e as { message?: string })?.message || 'Could not save your goals')
    } finally {
      setSaving(false)
    }
  }

  const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }
  const hasGoals = progress.length > 0

  return (
    <section className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <div className="flex items-start justify-between gap-2 mb-4">
        <div className="flex items-start gap-2">
          <Target size={16} className="mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
          <div>
            <h3 className="text-sm font-semibold">Goals</h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{scopeLabel} · by trading day</p>
          </div>
        </div>
        {!unavailable && !editing && (
          <button type="button" onClick={() => { setDraft(toDraft(goals)); setEditing(true); setError('') }}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs" style={{ ...inputStyle, color: 'var(--text-muted)' }}>
            <Pencil size={12} /> {hasGoals ? 'Edit' : 'Set goals'}
          </button>
        )}
      </div>

      {unavailable ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Weekly and monthly goals need a one-time database update: run <code>{GOALS_MIGRATION}</code> in the Supabase SQL Editor.
        </p>
      ) : editing ? (
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); save() }}>
          {PERIODS.map(p => (
            <fieldset key={p} className="grid grid-cols-2 gap-3">
              <legend className="text-xs uppercase tracking-wider mb-1.5" style={{ color: 'var(--text-muted)' }}>{p === 'week' ? 'Weekly' : 'Monthly'}</legend>
              <label className="space-y-1 text-xs" htmlFor={`${id}-${p}-target`}>
                <span style={{ color: 'var(--text-muted)' }}>Profit target ($)</span>
                <input id={`${id}-${p}-target`} inputMode="decimal" value={draft[p].target} placeholder="none"
                  onChange={e => { const v = e.target.value; setDraft(d => ({ ...d, [p]: { ...d[p], target: v } })) }}
                  className="w-full px-3 py-1.5 text-sm rounded-lg" style={inputStyle} />
              </label>
              <label className="space-y-1 text-xs" htmlFor={`${id}-${p}-loss`}>
                <span style={{ color: 'var(--text-muted)' }}>Max loss ($)</span>
                <input id={`${id}-${p}-loss`} inputMode="decimal" value={draft[p].loss} placeholder="none"
                  onChange={e => { const v = e.target.value; setDraft(d => ({ ...d, [p]: { ...d[p], loss: v } })) }}
                  className="w-full px-3 py-1.5 text-sm rounded-lg" style={inputStyle} />
              </label>
            </fieldset>
          ))}
          {error && <p className="text-xs" style={{ color: 'var(--red)' }}>{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="px-4 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-50"
              style={{ background: 'var(--accent)', color: '#000' }}>{saving ? 'Saving…' : 'Save goals'}</button>
            <button type="button" disabled={saving} onClick={() => { setEditing(false); setError('') }}
              className="px-4 py-1.5 rounded-lg text-sm" style={{ ...inputStyle, color: 'var(--text-muted)' }}>Cancel</button>
          </div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Leave both boxes of a period empty to remove that goal.</p>
        </form>
      ) : hasGoals ? (
        <div className="space-y-5">
          {progress.map(p => <GoalRow key={p.period} p={p} />)}
        </div>
      ) : (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Set a weekly or monthly profit target and a max loss to see your progress and pace here.
        </p>
      )}
    </section>
  )
}
