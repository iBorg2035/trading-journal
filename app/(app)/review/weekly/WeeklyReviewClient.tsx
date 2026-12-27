'use client'

import { signedUsd } from '@/lib/format'
import { useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useLeaveGuard } from '@/lib/useLeaveGuard'
import { shiftDateISO } from '@/lib/risk'
import { WEEKLY_PROMPTS, weekLabel, dayLabel, summarizeWeek, type WeeklyField } from '@/lib/weekly'
import { computeBehavior, REENTRY_MINUTES, LATE_TRADE_NUMBER } from '@/lib/behavior'
import { computeMistakeStats } from '@/lib/mistakes'
import type { WeeklyReview } from '@/lib/types'
import InsightsCard from '@/components/InsightsCard'
import AiCoach from '@/components/AiCoach'
import ShareImageButton from '@/components/ShareImageButton'
import { computeInsights, topInsights } from '@/lib/insights'
import type { MarketCalendar } from '@/lib/marketCalendar'
import { goalProgress, type Goal } from '@/lib/goals'
import RuleBreaksCard from '@/components/RuleBreaksCard'
import type { RuleBreakSummary } from '@/lib/planRules'

export interface WeekTrade {
  sequence_key?: string
  date: string
  time: string | null
  exit_time: string | null
  net_pnl: number | null
  account_id: string | null
  mistakes: string[] | null
  followed_plan: boolean | null
  reviewed: boolean
  side: string
  symbol: string
  session: string | null
  fees: number | null
  gross_pnl: number | null
  playbook: string | null
  emotion: string | null
  rating: number | null
}

type Draft = Record<WeeklyField, string>
const fromReview = (r: WeeklyReview | null | undefined): Draft =>
  Object.fromEntries(WEEKLY_PROMPTS.map(p => [p.field, r?.[p.field] ?? ''])) as Draft

const money = signedUsd
const dollars = (n: number) => `$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const pnlColor = (n: number) => (n > 0 ? 'var(--green)' : n < 0 ? 'var(--red)' : 'var(--text)')
const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }
const SIGNED_OUT = "You've been signed out. Sign in again, then retry — your text is kept here."

// One stat with a line under it (usually last week's value).
function Stat({ label, value, color, sub }: { label: string; value: string; color?: string; sub?: string }) {
  return (
    <div className="rounded-xl p-4" style={card}>
      <p className="text-xs uppercase tracking-wider mb-1" style={muted}>{label}</p>
      <p className="text-xl font-semibold" style={{ color: color ?? 'var(--text)' }}>{value}</p>
      {sub && <p className="text-xs mt-1" style={muted}>{sub}</p>}
    </div>
  )
}

export default function WeeklyReviewClient({ userId, week, currentWeek, thisWeek, lastWeek, reviews, loadError, weekGoal = null, today, ruleBreaks = null, calendar }: {
  userId: string
  week: string          // Monday of the week shown
  currentWeek: string   // Monday of the trading week in progress
  thisWeek: WeekTrade[]
  lastWeek: WeekTrade[]
  reviews: WeeklyReview[]
  loadError: boolean
  weekGoal?: Goal | null
  today?: string        // ET trading day (server), for the goal's pace this week
  // This week's trades checked against the plan rules and account limits (server);
  // null when nothing is being checked.
  ruleBreaks?: { summary: RuleBreakSummary; rulesText: string[] } | null
  calendar: MarketCalendar // FOMC / CPI / NFP days for the insights (server-loaded)
}) {
  const supabase = useMemo(() => createClient(), [])
  const [list, setList] = useState(reviews)
  const [saved, setSaved] = useState<WeeklyReview | null>(() => reviews.find(r => r.week_start === week) ?? null)
  const [draft, setDraft] = useState<Draft>(() => fromReview(saved))
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [error, setError] = useState('')
  const [justSaved, setJustSaved] = useState(false)

  const dirty = WEEKLY_PROMPTS.some(p => draft[p.field] !== (saved?.[p.field] ?? ''))
  useLeaveGuard(dirty || saving, 'You have unsaved changes to this review. Leave without saving?')

  const s = useMemo(() => summarizeWeek(thisWeek), [thisWeek])
  const l = useMemo(() => summarizeWeek(lastWeek), [lastWeek])
  const behavior = useMemo(() => computeBehavior(thisWeek), [thisWeek])
  const mistakes = useMemo(() => computeMistakeStats(thisWeek), [thisWeek])
  const lastReview = list.find(r => r.week_start === shiftDateISO(week, -7))
  const isCurrent = week === currentWeek
  // A single week has few trades, so groups of 3 count (the Dashboard uses 5).
  const insights = useMemo(() => topInsights(computeInsights(thisWeek, { calendar, minTrades: 3 }), 3, 1), [thisWeek, calendar])
  // Past weeks are judged on the whole week; the current one on its pace so far.
  const goal = useMemo(() => {
    if (!weekGoal) return null
    const asOf = isCurrent && today ? today : shiftDateISO(week, 6)
    return goalProgress(thisWeek, weekGoal, asOf)
  }, [weekGoal, thisWeek, isCurrent, today, week])

  async function save() {
    // !dirty: Cmd/Ctrl+Enter reaches here even though the Save button is disabled.
    if (savingRef.current || loadError || !dirty) return
    savingRef.current = true
    setSaving(true)
    setError('')
    setJustSaved(false)
    const values = Object.fromEntries(WEEKLY_PROMPTS.map(p => [p.field, draft[p.field].trim() === '' ? null : draft[p.field]])) as Record<WeeklyField, string | null>
    const empty = Object.values(values).every(v => v == null)
    try {
      if (empty) {
        // Everything cleared: remove the saved review instead of keeping an empty row.
        if (saved) {
          const { data, error: err } = await supabase.from('weekly_reviews').delete().eq('id', saved.id).select('id')
          if (err) throw err
          if ((data ?? []).length === 0) {
            const { data: { session } } = await supabase.auth.getSession()
            if (!session) throw new Error(SIGNED_OUT)
          }
        }
        setSaved(null)
        setList(prev => prev.filter(r => r.week_start !== week))
        setDraft(fromReview(null))
      } else {
        const { data, error: err } = await supabase
          .from('weekly_reviews')
          .upsert({ user_id: userId, week_start: week, ...values, updated_at: new Date().toISOString() }, { onConflict: 'user_id,week_start' })
          .select()
          .single()
        if (err) {
          const { data: { session } } = await supabase.auth.getSession()
          throw session ? err : new Error(SIGNED_OUT)
        }
        const row = data as WeeklyReview
        setSaved(row)
        setDraft(fromReview(row))
        setList(prev => [row, ...prev.filter(r => r.week_start !== week)].sort((a, b) => b.week_start.localeCompare(a.week_start)))
      }
      setJustSaved(true)
    } catch (e) {
      setError((e as { message?: string })?.message || 'Could not save the review')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const navBtn = 'p-2 rounded-lg transition-opacity hover:opacity-70'
  const pf = (v: number | null, count: number) => (count === 0 ? '—' : v == null ? '∞' : v.toFixed(2))

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Week picker */}
      <div className="flex items-center justify-between gap-2">
        <Link href={`/review/weekly?week=${shiftDateISO(week, -7)}`} aria-label="Previous week" className={navBtn} style={card}>
          <ChevronLeft size={18} />
        </Link>
        <div className="flex flex-wrap justify-center items-center gap-3 text-center">
          <h2 className="text-xl font-semibold">{weekLabel(week)}</h2>
          {isCurrent
            ? <span className="px-2 py-0.5 rounded text-xs font-semibold" style={{ background: 'var(--green-bg)', color: 'var(--green)' }}>This week</span>
            : <Link href="/review/weekly" className="px-3 py-1.5 rounded-lg text-sm" style={{ ...card, color: 'var(--text-muted)' }}>This week</Link>}
          <Link href={`/review?month=${week.slice(0, 7)}`} className="text-sm underline" style={muted}>Monthly review</Link>
          {s.count > 0 && <ShareImageButton trades={thisWeek} label={weekLabel(week)} buttonLabel="Share" />}
        </div>
        {isCurrent ? (
          <span aria-hidden="true" className={`${navBtn} opacity-30`} style={card}><ChevronRight size={18} /></span>
        ) : (
          <Link href={`/review/weekly?week=${shiftDateISO(week, 7)}`} aria-label="Next week" className={navBtn} style={card}>
            <ChevronRight size={18} />
          </Link>
        )}
      </div>

      {/* The week in numbers, against last week */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Net P&L" value={money(s.netPnl)} color={pnlColor(s.netPnl)} sub={`Last week: ${l.count ? money(l.netPnl) : 'no trades'}`} />
        <Stat label="Trades" value={String(s.count)} sub={`Last week: ${l.count}${l.days ? ` over ${l.days} day${l.days === 1 ? '' : 's'}` : ''}`} />
        <Stat label="Win rate" value={s.count ? `${s.winRate}%` : '—'} sub={`Last week: ${l.count ? `${l.winRate}%` : '—'}`} />
        <Stat label="Profit factor" value={pf(s.profitFactor, s.count)} sub={`Last week: ${pf(l.profitFactor, l.count)}`} />
        <Stat label="Avg win" value={s.wins ? money(s.avgWin) : '—'} color="var(--green)" sub={`Last week: ${l.wins ? money(l.avgWin) : '—'}`} />
        <Stat label="Avg loss" value={s.losses ? money(s.avgLoss) : '—'} color="var(--red)" sub={`Last week: ${l.losses ? money(l.avgLoss) : '—'}`} />
        <Stat label="Best day" value={s.bestDay ? money(s.bestDay.pnl) : '—'} color="var(--green)" sub={s.bestDay ? dayLabel(s.bestDay.date) : undefined} />
        <Stat label="Worst day" value={s.worstDay ? money(s.worstDay.pnl) : '—'} color="var(--red)" sub={s.worstDay ? dayLabel(s.worstDay.date) : undefined} />
      </div>

      {/* The weekly goal (set on the Dashboard) against this week */}
      {goal && (
        <div className="rounded-xl px-5 py-4 text-sm flex flex-wrap items-baseline gap-x-4 gap-y-1" style={card}>
          <span className="text-xs uppercase tracking-wider" style={muted}>Weekly goal</span>
          {goal.target != null && <span>Target <b>{dollars(goal.target)}</b></span>}
          {goal.lossLimit != null && <span>Max loss <b>{dollars(goal.lossLimit)}</b></span>}
          <span className="font-semibold" style={{
            color: goal.status === 'reached' || goal.status === 'on_pace' ? 'var(--green)'
              : goal.status === 'limit_hit' ? 'var(--red)' : goal.status === 'behind' ? 'var(--yellow)' : 'var(--text-muted)',
          }}>
            {goal.status === 'reached' ? `Reached — ${money(goal.pnl)}`
              : goal.status === 'limit_hit' ? `Max loss hit — ${money(goal.pnl)}`
              : goal.status === 'on_pace' ? `On pace — ${money(goal.pnl)} so far`
              : goal.status === 'behind' ? (isCurrent ? `Behind pace — ${money(goal.pnl)} so far` : `Missed by ${dollars(goal.target! - goal.pnl)}`)
              : `${money(goal.pnl)} this week`}
          </span>
        </div>
      )}

      {/* Trades this week that broke a rule the journal checks */}
      {ruleBreaks && (
        <RuleBreaksCard summary={ruleBreaks.summary} rulesText={ruleBreaks.rulesText} scope={isCurrent ? 'this week' : 'that week'}
          href={`/trades?rule=any&from=${week}&to=${shiftDateISO(week, 6)}`} />
      )}

      {/* Patterns and mistakes this week — the raw material for the prompts below */}
      {s.count > 0 && (
        <div className="rounded-xl p-5 space-y-2 text-sm" style={card}>
          <p className="text-xs uppercase tracking-wider" style={muted}>This week&apos;s patterns</p>
          <ul className="space-y-1">
            <li>After a loss: {behavior.afterLoss.count
              ? <><span style={{ color: pnlColor(behavior.afterLoss.netPnl) }}>{money(behavior.afterLoss.netPnl)}</span> over {behavior.afterLoss.count} trade{behavior.afterLoss.count === 1 ? '' : 's'} ({behavior.afterLoss.winRate}% win rate)</>
              : 'no trades'}</li>
            <li>Re-entries within {REENTRY_MINUTES} min of a loss: {behavior.reentry.count
              ? <><span style={{ color: pnlColor(behavior.reentry.netPnl) }}>{money(behavior.reentry.netPnl)}</span> over {behavior.reentry.count}</>
              : 'none'}</li>
            <li>{LATE_TRADE_NUMBER}th+ trades of a day: {behavior.lateTrades.count
              ? <><span style={{ color: pnlColor(behavior.lateTrades.netPnl) }}>{money(behavior.lateTrades.netPnl)}</span> over {behavior.lateTrades.count}</>
              : 'none'}</li>
            {mistakes.byMistake.length > 0 && (
              <li>Mistakes tagged: {mistakes.byMistake.slice(0, 3).map((m, i) => (
                <span key={m.key}>{i > 0 && ', '}{m.label} ×{m.count} (<span style={{ color: pnlColor(m.netPnl) }}>{money(m.netPnl)}</span>)</span>
              ))}{mistakes.byMistake.length > 3 && ', …'}</li>
            )}
            <li style={muted}>{mistakes.reviewed} of {mistakes.total} trades reviewed.</li>
          </ul>
        </div>
      )}

      {/* Insight of the week: the biggest leak, and what worked */}
      {s.count > 0 && (
        <InsightsCard insights={insights} title="Insight of the week"
          subtitle="From this week's trades, biggest money first"
          empty="Nothing stands out this week — not enough trades in any one pattern to call it.">
          <AiCoach key={week} from={week} to={shiftDateISO(week, 6)} />
        </InsightsCard>
      )}

      {/* Last week's commitment */}
      {lastReview?.rule_change && (
        <div className="rounded-xl px-5 py-4 text-sm" style={{ background: 'color-mix(in srgb, var(--yellow) 8%, transparent)', border: '1px solid var(--yellow)' }}>
          <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--yellow)' }}>Last week you said you&apos;d change</p>
          <p className="whitespace-pre-wrap">{lastReview.rule_change}</p>
        </div>
      )}

      {/* The review itself */}
      <div className="rounded-xl p-5 space-y-4" style={card}
        onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save() } }}>
        {WEEKLY_PROMPTS.map(p => (
          <div key={p.field} className="space-y-1.5">
            <label htmlFor={`weekly-${p.field}`} className="text-sm font-semibold">{p.label}</label>
            <textarea id={`weekly-${p.field}`} value={draft[p.field]} readOnly={saving || loadError}
              onChange={e => { const v = e.target.value; setDraft(d => ({ ...d, [p.field]: v })); setJustSaved(false) }}
              rows={p.field === 'rule_change' ? 2 : 3} placeholder={p.placeholder}
              className="w-full px-3 py-2 text-sm rounded-lg resize-y"
              style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={save} disabled={saving || loadError || !dirty}
            className="px-5 py-2 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--accent)', color: '#000' }}>
            {saving ? 'Saving…' : 'Save review'}
          </button>
          <span className="text-xs" style={muted}>
            {dirty ? 'Unsaved changes · Cmd/Ctrl+Enter to save' : justSaved ? (saved ? 'Saved' : 'Review removed') : saved ? 'Saved' : ''}
          </span>
          {error && <span className="text-sm" role="alert" style={{ color: 'var(--red)' }}>{error}</span>}
        </div>
      </div>

      {/* Past reviews */}
      <div className="rounded-xl p-5" style={card}>
        <h3 className="text-sm font-semibold mb-3">Past reviews</h3>
        {list.length === 0 ? (
          <p className="text-sm" style={muted}>{loadError ? 'Reviews could not be loaded.' : 'No saved reviews yet. They’ll appear here, newest first.'}</p>
        ) : (
          <ul className="space-y-1">
            {list.map(r => {
              const snippet = r.rule_change || r.lesson || r.went_well || r.didnt_work || r.notes || ''
              const active = r.week_start === week
              return (
                <li key={r.id}>
                  <Link prefetch={false} href={`/review/weekly?week=${r.week_start}`} className="flex flex-wrap gap-x-3 px-3 py-2 rounded-lg hover:opacity-80"
                    style={{ background: active ? 'var(--bg-hover)' : 'transparent' }}>
                    <span className="text-sm font-semibold whitespace-nowrap">{weekLabel(r.week_start)}</span>
                    <span className="text-sm truncate min-w-0 flex-1" style={muted}>{snippet.split('\n')[0]}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
