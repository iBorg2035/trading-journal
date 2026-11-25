// Weekly and monthly P&L goals: a profit target and an optional max loss per period,
// tracked by TRADING day (18:00 ET rollover), like every other stat. Table
// trading_goals comes from supabase/migrations/20261124200000_trade_rating_and_goals.sql.

import { shiftDateISO, tradingDate } from './risk'
import { isTradingDay } from './staleness'
import { mondayOf } from './weekly'

export { RATING_MIGRATION as GOALS_MIGRATION } from './rating'

export type GoalPeriod = 'week' | 'month'

export interface Goal {
  period: GoalPeriod
  profit_target: number | null
  loss_limit: number | null
}

export type GoalStatus = 'limit_hit' | 'reached' | 'on_pace' | 'behind' | 'no_target'

export interface GoalProgress {
  period: GoalPeriod
  from: string
  to: string
  pnl: number
  target: number | null
  lossLimit: number | null
  targetPct: number | null     // pnl / target (can be negative or > 1)
  limitUsedPct: number | null  // how much of the max loss the period's loss uses (0..1+)
  pace: number | null          // P&L that would be "on pace" for the target by today
  daysTotal: number            // trading days in the period
  daysSoFar: number            // trading days from its start through today
  status: GoalStatus
}

const lastOfMonth = (iso: string) => {
  const [y, m] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

// The period containing `today` (a trading day): Monday–Sunday, or the calendar month.
export function periodBounds(period: GoalPeriod, today: string): { from: string; to: string } {
  if (period === 'week') {
    const from = mondayOf(today)
    return { from, to: shiftDateISO(from, 6) }
  }
  return { from: `${today.slice(0, 7)}-01`, to: lastOfMonth(today) }
}

function tradingDaysIn(from: string, to: string): number {
  let n = 0
  for (let d = from; d <= to; d = shiftDateISO(d, 1)) if (isTradingDay(d)) n++
  return n
}

const r2 = (n: number) => Math.round(n * 100) / 100

export function goalProgress(
  trades: { date: string; time: string | null; net_pnl: number | null }[],
  goal: Goal,
  today: string,
): GoalProgress {
  const { from, to } = periodBounds(goal.period, today)
  let pnl = 0
  for (const t of trades) {
    if (t.net_pnl == null) continue
    const d = tradingDate(t.date, t.time)
    if (d >= from && d <= to) pnl += t.net_pnl
  }
  pnl = r2(pnl)
  const target = goal.profit_target && goal.profit_target > 0 ? goal.profit_target : null
  const lossLimit = goal.loss_limit && goal.loss_limit > 0 ? goal.loss_limit : null
  const daysTotal = tradingDaysIn(from, to)
  const daysSoFar = tradingDaysIn(from, today < to ? today : to)
  const pace = target != null && daysTotal > 0 ? r2((target * daysSoFar) / daysTotal) : null
  const limitHit = lossLimit != null && pnl <= -lossLimit
  const status: GoalStatus = limitHit ? 'limit_hit'
    : target == null ? 'no_target'
    : pnl >= target ? 'reached'
    : pnl >= (pace ?? 0) ? 'on_pace'
    : 'behind'
  return {
    period: goal.period, from, to, pnl, target, lossLimit,
    targetPct: target != null ? pnl / target : null,
    limitUsedPct: lossLimit != null ? Math.max(0, -pnl) / lossLimit : null,
    pace, daysTotal, daysSoFar, status,
  }
}

// A goal input: blank = no goal; otherwise a positive dollar amount.
export function parseGoalAmount(s: string): number | null | 'invalid' {
  const t = s.replace(/[$,\s]/g, '')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 'invalid'
}

// A saved trading_goals row (one per user × scope × period).
export interface GoalRow extends Goal {
  id?: string
  scope: string
}

// Rows → one goal per period (numeric columns can arrive as strings).
export function goalsByPeriod(rows: { period: string; profit_target: number | string | null; loss_limit: number | string | null }[]): Partial<Record<GoalPeriod, Goal>> {
  const out: Partial<Record<GoalPeriod, Goal>> = {}
  for (const r of rows) {
    if (r.period !== 'week' && r.period !== 'month') continue
    const num = (v: number | string | null) => (v == null || v === '' ? null : Number(v))
    out[r.period] = { period: r.period, profit_target: num(r.profit_target), loss_limit: num(r.loss_limit) }
  }
  return out
}

// Missing table (migration not run yet) — PostgREST says "schema cache" / 42P01.
export const isMissingGoalsTable = (msg: string | null | undefined) =>
  !!msg && /trading_goals/.test(msg) && /schema cache|does not exist|42P01|PGRST205/i.test(msg)
