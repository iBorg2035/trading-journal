// What the AI coach (app/api/coach) is given: AGGREGATES of the trades in a range —
// totals, sequence patterns, breakdowns, the rule-based findings — never individual
// trades, notes, or account names/ids. Pure, so it's testable and the route stays thin.

import { summarizeWeek, isISODate } from './weekly'
import { computeBehavior } from './behavior'
import { computeMistakeStats } from './mistakes'
import { computeInsights, type InsightTrade } from './insights'
import { computeCombos } from './combos'
import { breakdownBy, type Bucket, type BreakdownRow } from './breakdown'
import { shiftDateISO, tradingDate } from './risk'
import { sessionFor, sessionLabel } from './sessions'
import type { RuleBreakSummary } from './planRules'
import type { MarketCalendar } from './marketCalendar'

export interface CoachRange {
  from: string
  to: string
  prevFrom: string | null // the equal-length period just before (short ranges only)
  prevTo: string | null
}

// Longer ranges ("all time") get no "previous period" — it would mean little.
export const MAX_PREV_SPAN_DAYS = 31
export const MIN_COACH_TRADES = 3

const dayNumber = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000

// The request body → a validated trading-day range, or null.
export function parseCoachRange(body: unknown): CoachRange | null {
  if (!body || typeof body !== 'object') return null
  const { from, to } = body as { from?: unknown; to?: unknown }
  if (typeof from !== 'string' || typeof to !== 'string' || !isISODate(from) || !isISODate(to) || from > to) return null
  const span = dayNumber(to) - dayNumber(from) + 1
  return span <= MAX_PREV_SPAN_DAYS
    ? { from, to, prevFrom: shiftDateISO(from, -span), prevTo: shiftDateISO(from, -1) }
    : { from, to, prevFrom: null, prevTo: null }
}

export function inTradingRange<T extends { date: string; time: string | null }>(trades: T[], from: string, to: string): T[] {
  return trades.filter(t => { const d = tradingDate(t.date, t.time); return d >= from && d <= to })
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const bucket = (b: Bucket) => ({ trades: b.count, winRate: b.winRate, netPnl: b.netPnl, avgPnl: b.avgPnl })
const rows = (rs: BreakdownRow[]) => rs.filter(r => r.key !== '').map(r => ({ value: r.label, ...bucket(r) }))

function summary(trades: InsightTrade[]) {
  const s = summarizeWeek(trades)
  return {
    trades: s.count, wins: s.wins, losses: s.losses, winRate: s.winRate, netPnl: s.netPnl,
    profitFactor: s.profitFactor, avgWin: s.avgWin, avgLoss: s.avgLoss, tradingDays: s.days,
    bestDay: s.bestDay, worstDay: s.worstDay,
  }
}

// `calendar`: news days (lib/marketCalendar). `ruleBreaks`: the range's trades checked
// against the trader's own rules (lib/planRules); `checking` describes the rules in
// words (no account names).
export function buildCoachInput(trades: InsightTrade[], prevTrades: InsightTrade[] | null, range: CoachRange,
  { calendar, ruleBreaks = null }: { calendar: MarketCalendar; ruleBreaks?: { checking: string[]; summary: RuleBreakSummary } | null }) {
  const closed = trades.filter(t => t.net_pnl != null)
  const b = computeBehavior(closed)
  const m = 'mistakes' in (closed[0] ?? {}) ? computeMistakeStats(closed) : null
  const combos = computeCombos(closed, { calendar, minTrades: MIN_COACH_TRADES, top: 3 })
  const symbols = rows(breakdownBy(closed, t => t.symbol?.trim().toUpperCase() || null))
  return {
    period: { from: range.from, to: range.to },
    summary: summary(closed),
    previousPeriod: prevTrades && range.prevFrom
      ? { from: range.prevFrom, to: range.prevTo, ...summary(prevTrades.filter(t => t.net_pnl != null)) }
      : null,
    sequence: {
      allTrades: bucket(b.baseline),
      afterALossSameDay: bucket(b.afterLoss),
      reenteredWithin10MinOfALoss: bucket(b.reentry),
      after2PlusLossesInARow: bucket(b.afterLossStreak),
      sixthOrLaterTradeOfDay: bucket(b.lateTrades),
    },
    byWeekday: rows(breakdownBy(closed, t => WEEKDAYS[new Date(`${tradingDate(t.date, t.time)}T12:00:00Z`).getUTCDay()])),
    bySession: rows(breakdownBy(closed, t => { const s = t.session || sessionFor(t.time, t.date); return s ? sessionLabel(s) : null })),
    bySide: rows(breakdownBy(closed, t => (t.side === 'long' ? 'Long' : t.side === 'short' ? 'Short' : null))),
    bySymbol: symbols.length > 1 ? symbols : undefined,
    taggedMistakes: m && m.byMistake.length
      ? { reviewedTrades: m.reviewed, top: m.byMistake.slice(0, 3).map(r => ({ mistake: r.label, ...bucket(r) })) }
      : undefined,
    bestCombinations: combos.best.map(c => ({ combination: c.label, ...bucket(c) })),
    worstCombinations: combos.worst.map(c => ({ combination: c.label, ...bucket(c) })),
    findings: computeInsights(closed, { calendar, minTrades: MIN_COACH_TRADES }).map(i => ({ tone: i.tone, finding: i.title, detail: i.detail })),
    planRuleBreaks: ruleBreaks ? {
      rulesChecked: ruleBreaks.checking,
      tradesChecked: ruleBreaks.summary.checked,
      tradesThatBrokeARule: ruleBreaks.summary.trades,
      netPnlOfThoseTrades: ruleBreaks.summary.netPnl,
      byRule: ruleBreaks.summary.byRule.map(r => ({ rule: r.label, trades: r.trades, netPnl: r.netPnl })),
    } : undefined,
  }
}
