import { tradingDate, currentTradingDate, localISO } from './risk'

// Quick period filters shared by Dashboard, Trades and Analytics so all three agree
// on which trades a period contains. (Backtest keeps its own, calendar-based on
// backtested_on, deliberately.)
export const PERIODS = ['Today', 'Week', 'Month', 'YTD'] as const
export type Period = typeof PERIODS[number]

// Bucket by TRADING day, not calendar day — a Sunday-evening Globex session (stored
// under Sunday's calendar date) belongs to Monday's trading day, and would otherwise
// vanish from "Today" the moment the clock ticks past midnight into Monday. Safe to
// use browser-local Date methods here: only client components call this, so the
// local clock IS the trader's own (unlike a server component, which runs in UTC).
// Rows without a time (e.g. journal days) are taken as already dated to their
// trading day — tradingDate(date, null) returns the date unchanged.
export function filterByPeriod<T extends { date: string; time?: string | null }>(rows: T[], period: Period): T[] {
  const now = new Date()
  const today = currentTradingDate(now)
  const td = (r: T) => tradingDate(r.date, r.time ?? null)
  if (period === 'Today') return rows.filter(r => td(r) === today)
  if (period === 'Week') {
    const start = new Date(now); start.setDate(now.getDate() - now.getDay())
    return rows.filter(r => td(r) >= localISO(start))
  }
  if (period === 'Month') return rows.filter(r => td(r).startsWith(today.slice(0, 7)))
  if (period === 'YTD') return rows.filter(r => td(r).startsWith(today.slice(0, 4)))
  return rows
}

// Manual From/To date range, on the same TRADING-day basis as the period buttons, so a
// Calendar/Review day link (/trades?from=D&to=D) shows exactly the trades that day's
// cell counted — including the prior evening's session. Empty bound = open-ended.
export function filterByDateRange<T extends { date: string; time?: string | null }>(rows: T[], from: string, to: string): T[] {
  if (!from && !to) return rows
  return rows.filter(r => {
    const d = tradingDate(r.date, r.time ?? null)
    return (!from || d >= from) && (!to || d <= to)
  })
}
