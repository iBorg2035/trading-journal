// Weekly review helpers. A week runs Monday–Sunday by TRADING day, so the Sunday
// 18:00 ET open (trading day = Monday) is part of the week it starts. Weeks are keyed
// by their Monday (YYYY-MM-DD). Pure and zone-free: safe on the server and client.

import { shiftDateISO, tradingDate } from './risk'

export const WEEKLY_PROMPTS = [
  { field: 'went_well', label: 'What went well?', placeholder: 'Setups you executed well, rules you kept…' },
  { field: 'didnt_work', label: "What didn't work?", placeholder: 'Trades, habits or conditions that cost you…' },
  { field: 'lesson', label: 'Biggest mistake or lesson', placeholder: 'The one thing to remember from this week' },
  { field: 'rule_change', label: 'One rule to change next week', placeholder: 'e.g. Stop after 2 losses in a row' },
  { field: 'notes', label: 'Other notes', placeholder: 'Anything else' },
] as const

export type WeeklyField = typeof WEEKLY_PROMPTS[number]['field']

// Strict YYYY-MM-DD that is a real date (2026-02-30 is rejected).
export function isISODate(s: string | null | undefined): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

// The Monday of the week containing `iso`.
export function mondayOf(iso: string): string {
  const dow = new Date(`${iso}T12:00:00Z`).getUTCDay() // 0 = Sunday
  return shiftDateISO(iso, -((dow + 6) % 7))
}

const labelFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
const shortFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })

// "Nov 23 – Nov 27, 2026": Monday to Friday, the days that hold trades.
export function weekLabel(monday: string): string {
  return `${shortFmt.format(new Date(`${monday}T12:00:00Z`))} – ${labelFmt.format(new Date(`${shiftDateISO(monday, 4)}T12:00:00Z`))}`
}

// Weekday + date for a trading day, e.g. "Tue, Nov 24".
const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
export const dayLabel = (iso: string) => dayFmt.format(new Date(`${iso}T12:00:00Z`))

export interface WeekSummary {
  count: number
  wins: number
  losses: number
  winRate: number            // 0..100, one decimal
  netPnl: number
  profitFactor: number | null // null = no losing trades (or no trades)
  avgWin: number
  avgLoss: number
  days: number               // trading days with at least one trade
  bestDay: { date: string; pnl: number } | null
  worstDay: { date: string; pnl: number } | null
}

const r2 = (n: number) => Math.round(n * 100) / 100

// Stats for one week's closed trades (raw date/time; grouped by trading day here).
export function summarizeWeek(trades: { date: string; time: string | null; net_pnl: number | null }[]): WeekSummary {
  const pnls = trades.filter(t => t.net_pnl != null)
  const wins = pnls.filter(t => (t.net_pnl as number) > 0).map(t => t.net_pnl as number)
  const losses = pnls.filter(t => (t.net_pnl as number) < 0).map(t => t.net_pnl as number)
  const gross = wins.reduce((s, p) => s + p, 0)
  const lost = -losses.reduce((s, p) => s + p, 0)
  const byDay = new Map<string, number>()
  for (const t of pnls) {
    const d = tradingDate(t.date, t.time)
    byDay.set(d, (byDay.get(d) ?? 0) + (t.net_pnl as number))
  }
  const days = [...byDay.entries()].map(([date, pnl]) => ({ date, pnl: r2(pnl) })).sort((a, b) => a.date.localeCompare(b.date))
  const best = days.reduce<typeof days[number] | null>((b, d) => (!b || d.pnl > b.pnl ? d : b), null)
  const worst = days.reduce<typeof days[number] | null>((w, d) => (!w || d.pnl < w.pnl ? d : w), null)
  return {
    count: pnls.length,
    wins: wins.length,
    losses: losses.length,
    winRate: pnls.length ? Math.round((wins.length / pnls.length) * 1000) / 10 : 0,
    netPnl: r2(pnls.reduce((s, t) => s + (t.net_pnl as number), 0)),
    profitFactor: lost > 0 ? r2(gross / lost) : null,
    avgWin: wins.length ? r2(gross / wins.length) : 0,
    avgLoss: losses.length ? r2(-lost / losses.length) : 0,
    days: days.length,
    bestDay: best && best.pnl > 0 ? best : null,
    worstDay: worst && worst.pnl < 0 ? worst : null,
  }
}
