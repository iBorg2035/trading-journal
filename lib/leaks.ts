// Where the money went: the habits that cost money, priced from the trades
// themselves (order, timing, size of loss) — no tagging needed. Monthly Review shows
// one month of it plus a month-by-month trend so a leak can be watched shrinking.
// Pure: the page, the trend table and the tests share it.
//
// Sequences come from lib/behavior walkSequence (per account and trading day, or one
// sequence in the copies-once view), so "after a loss" means the same thing here as
// on Analytics, the Trades auto-tags and the rule checks.

import { walkSequence, REENTRY_MINUTES, LATE_TRADE_NUMBER, type SequenceTrade } from './behavior'
import { summarize, type Bucket } from './breakdown'
import { tradingDate } from './risk'
import { SESSIONS, sessionFor, sessionLabel } from './sessions'
import { inEntryWindow, entryWindowLabel, parseHHMM, type LimitsByAccount } from './planRules'
import type { StopCheck } from './stopCheck'

// Risk per trade when the Trading Plan doesn't set a max loss per trade (its text
// says "$250 per trade max"). A loss bigger than this means the stop didn't hold;
// what went past it is the cost.
export const MAX_RISK_PER_TRADE = 250
// "Stop after N losses in a row" when the Trading Plan doesn't set one.
export const DEFAULT_LOSSES_IN_ROW = 2

export interface LeakTrade extends SequenceTrade {
  session?: string | null
  // Would a stop at the max loss have closed it before its own exit (lib/stopCheck)?
  // null: couldn't be checked. Left out: not checked, and that what-if isn't shown.
  stop?: StopCheck | null
}

export interface LeakOptions {
  limits: LimitsByAccount        // daily loss limit per account
  blockedSessions: string[]      // Trading Plan: sessions you don't trade
  maxLossesInRow: number | null  // Trading Plan: stop after N losses in a row
  maxRisk?: number               // Trading Plan max loss per trade; default MAX_RISK_PER_TRADE
  reentryMinutes?: number        // Trading Plan wait after a loss; default: within REENTRY_MINUTES
  entryWindow?: { start: string; end: string } | null // Trading Plan entry window ('HH:MM' ET)
}

export type LeakKey = 'reentry' | 'loss_streak' | 'past_limit' | 'late' | 'blocked' | 'big_loss' | 'outside_window'

export interface Leak extends Bucket {
  key: LeakKey
  label: string
  note: string
  cost: number // money lost to it: net P&L of those trades, or (big losses) the part beyond max risk; 0 when they made money
}

export interface WhatIf {
  key: string
  label: string
  net: number
  trades: number
  note?: string    // what the number rests on
  atBest?: boolean // some trades couldn't be fully checked: the real result can only be lower
}

export interface HourRow extends Bucket { hour: number }
export interface SessionRow extends Bucket { session: string; label: string; hours: string }

export interface LeakReport {
  summary: Bucket & { avgWin: number; avgLoss: number }
  leaks: Leak[]                  // biggest cost first; only ones that happened
  daysPastLimit: { days: number; ofDays: number; net: number } // trading days that ended past the daily loss limit
  whatIf: WhatIf[]               // first row: what actually happened
  bySession: SessionRow[]        // session order
  byHour: HourRow[]              // entry hour, ET, in trading-day order (18:00 first)
}

const r2 = (n: number) => Math.round(n * 100) / 100

interface Seen {
  t: LeakTrade
  pnl: number
  reentry: boolean
  streak: number
  n: number
  pastLimit: boolean
  stopStreak: boolean  // an earlier trade that day already hit the losses-in-row stop
  stopLimit: boolean   // the day was already past the daily loss limit
  blocked: boolean
  outside: boolean     // opened outside the entry window
  dayKey: string
}

function walk(trades: LeakTrade[], o: LeakOptions): Seen[] {
  const out: Seen[] = []
  const streakStop = o.maxLossesInRow ?? DEFAULT_LOSSES_IN_ROW
  const stopped = new Set<string>()
  const limitHit = new Set<string>()
  const blocked = new Set(o.blockedSessions)
  const w = o.entryWindow
  walkSequence(trades, (t, ctx) => {
    const at = parseHHMM(t.time?.slice(0, 5))
    const day = `${t.sequence_key ?? t.account_id ?? ''}|${tradingDate(t.date, t.time)}`
    const limit = t.account_id ? o.limits[t.account_id]?.daily_loss_limit ?? null : null
    const pastLimit = limit != null && ctx.dayPnl <= -limit
    if (ctx.streak <= -streakStop) stopped.add(day)
    if (pastLimit) limitHit.add(day)
    out.push({
      t, pnl: t.net_pnl as number, streak: ctx.streak, n: ctx.n, pastLimit,
      reentry: o.reentryMinutes != null ? ctx.lossGap != null && ctx.lossGap < o.reentryMinutes : ctx.reentry,
      outside: !!w && !!at && !inEntryWindow(at, w.start, w.end),
      stopStreak: stopped.has(day), stopLimit: limitHit.has(day), dayKey: day,
      blocked: blocked.has(t.session || sessionFor(t.time)),
    })
  })
  return out
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// A hard stop on every trade, once each one was checked against prices. Until then
// there's no line at all: cutting the big losses alone (what this used to do) leaves out
// the trades the stop would also have closed early, and showed thousands too much.
function stopWhatIf(seen: Seen[], maxRisk: number): WhatIf[] {
  if (!seen.length || seen.some(s => s.t.stop === undefined)) return []
  const over = (s: Seen) => s.pnl < -maxRisk
  const rest = seen.filter(s => !over(s))
  const cut = seen.length - rest.length
  const closed = rest.filter(s => s.t.stop?.hit).length
  const noExitTime = rest.filter(s => s.t.stop && !s.t.stop.hit && !s.t.stop.exact).length
  const unchecked = rest.filter(s => s.t.stop === null).length
  const dipped = `${plural(closed, 'trade')} that went past the stop first and ended better`
  return [{
    key: 'cap',
    label: `A $${maxRisk} stop on every trade`,
    net: r2(seen.reduce((sum, s) => sum + (over(s) || s.t.stop?.hit ? -maxRisk : s.pnl), 0)),
    trades: seen.length,
    atBest: noExitTime + unchecked > 0,
    note: [
      cut && closed ? `Shortens ${plural(cut, 'loss', 'losses')}, but also closes ${dipped}.`
        : cut ? `Shortens ${plural(cut, 'loss', 'losses')} and closes no other trade early.`
        : closed ? `Closes ${dipped}.`
        : 'No trade went that far against you.',
      noExitTime ? `Best case: ${plural(noExitTime, 'trade has', 'trades have')} no exit time saved, so it may have closed more.` : '',
      unchecked ? `${plural(unchecked, 'trade')} couldn't be checked against prices.` : '',
    ].filter(Boolean).join(' '),
  }]
}

// ET entry hour → position in the trading day (18:00 first).
const hourOrder = (h: number) => (h + 6) % 24

export function leakReport(trades: LeakTrade[], o: LeakOptions): LeakReport {
  const maxRisk = o.maxRisk ?? MAX_RISK_PER_TRADE
  const streakStop = o.maxLossesInRow ?? DEFAULT_LOSSES_IN_ROW
  const reentryText = `New trade within ${o.reentryMinutes ?? REENTRY_MINUTES} min of a loss`
  const windowText = o.entryWindow ? entryWindowLabel(o.entryWindow.start, o.entryWindow.end) : ''
  const seen = walk(trades, o)
  const pnls = seen.map(s => s.pnl)
  const base = summarize(pnls)
  const wins = pnls.filter(p => p > 0), losses = pnls.filter(p => p < 0)
  const avg = (xs: number[]) => (xs.length ? r2(xs.reduce((a, b) => a + b, 0) / xs.length) : 0)

  const leak = (key: LeakKey, label: string, note: string, pick: (s: Seen) => boolean): Leak => {
    const b = summarize(seen.filter(pick).map(s => s.pnl))
    return { key, label, note, ...b, cost: Math.max(0, -b.netPnl) }
  }
  const big = seen.filter(s => s.pnl < -maxRisk)
  const bigBucket = summarize(big.map(s => s.pnl))
  const leaks: Leak[] = [
    leak('reentry', reentryText, 'Jumping back in right after a losing trade', s => s.reentry),
    leak('loss_streak', `After ${streakStop} losses in a row`, `Your plan: stop after ${streakStop} losses in a row`, s => s.streak <= -streakStop),
    leak('past_limit', 'After the daily loss limit', 'Trades opened once the day was already past the limit', s => s.pastLimit),
    leak('late', `${LATE_TRADE_NUMBER}th+ trade of the day`, 'Overtrading', s => s.n >= LATE_TRADE_NUMBER),
    ...(o.blockedSessions.length
      ? [leak('blocked', "In sessions you don't trade", o.blockedSessions.map(sessionLabel).join(', '), s => s.blocked)]
      : []),
    ...(o.entryWindow ? [leak('outside_window', 'Outside your entry window', `Your window: ${windowText}`, s => s.outside)] : []),
    { key: 'big_loss' as const, label: `Losses over $${maxRisk}`, note: `Stop didn't hold: cost is the part beyond $${maxRisk}, not counting trades a stop would also have closed`,
      ...bigBucket, cost: r2(-big.reduce((sum, s) => sum + (s.pnl + maxRisk), 0)) },
  ].filter(l => l.count > 0).sort((a, b) => b.cost - a.cost || b.count - a.count)

  // Days that ended past their limit.
  const days = new Map<string, { pnl: number; limit: number | null }>()
  for (const s of seen) {
    const d = days.get(s.dayKey) ?? { pnl: 0, limit: s.t.account_id ? o.limits[s.t.account_id]?.daily_loss_limit ?? null : null }
    d.pnl += s.pnl
    days.set(s.dayKey, d)
  }
  const over = [...days.values()].filter(d => d.limit != null && d.pnl < -d.limit)

  const sumIf = (pick: (s: Seen) => boolean) => {
    const kept = seen.filter(pick)
    return { net: r2(kept.reduce((a, s) => a + s.pnl, 0)), trades: kept.length }
  }
  const core = (s: Seen) => !s.reentry && !s.stopStreak && !s.stopLimit && !s.blocked && !s.outside
  const whatIf: WhatIf[] = [
    { key: 'actual', label: 'What actually happened', ...sumIf(() => true) },
    { key: 'no_reentry', label: `No ${reentryText.charAt(0).toLowerCase()}${reentryText.slice(1)}`, ...sumIf(s => !s.reentry) },
    { key: 'stop_streak', label: `Stop for the day after ${streakStop} losses in a row`, ...sumIf(s => !s.stopStreak) },
    { key: 'stop_limit', label: 'Stop at the daily loss limit', ...sumIf(s => !s.stopLimit) },
    ...(o.blockedSessions.length ? [{ key: 'no_blocked', label: "Skip sessions you don't trade", ...sumIf(s => !s.blocked) }] : []),
    ...(o.entryWindow ? [{ key: 'no_window', label: `Only enter ${windowText}`, ...sumIf(s => !s.outside) }] : []),
    { key: 'all', label: 'All of the above', ...sumIf(core) },
    ...stopWhatIf(seen, maxRisk),
  ]

  const bySession = SESSIONS
    .map(x => ({ session: x.value, label: x.label, hours: x.hours, ...summarize(seen.filter(s => (s.t.session || sessionFor(s.t.time)) === x.value).map(s => s.pnl)) }))
    .filter(r => r.count > 0)
  const hours = new Map<number, number[]>()
  for (const s of seen) {
    const h = s.t.time ? parseInt(s.t.time.slice(0, 2), 10) : NaN
    if (!Number.isFinite(h)) continue
    hours.set(h, [...(hours.get(h) ?? []), s.pnl])
  }
  const byHour = [...hours.entries()]
    .sort(([a], [b]) => hourOrder(a) - hourOrder(b))
    .map(([hour, ps]) => ({ hour, ...summarize(ps) }))

  return {
    summary: { ...base, avgWin: avg(wins), avgLoss: avg(losses) },
    leaks,
    daysPastLimit: { days: over.length, ofDays: days.size, net: r2(over.reduce((a, d) => a + d.pnl, 0)) },
    whatIf,
    bySession,
    byHour,
  }
}

export interface TrendRow {
  month: string                  // YYYY-MM (trading days)
  trades: number
  net: number
  winRate: number
  avgWin: number
  avgLoss: number
  cost: Record<LeakKey, number>  // 0 when that leak didn't cost money that month
  daysPastLimit: number
}

// One row per trading month, oldest first. Sequences restart every trading day
// anyway, so cutting on trading-day months never splits one.
export function leakTrend(trades: LeakTrade[], o: LeakOptions): TrendRow[] {
  const byMonth = new Map<string, LeakTrade[]>()
  for (const t of trades) {
    if (t.net_pnl == null) continue
    const m = tradingDate(t.date, t.time).slice(0, 7)
    byMonth.set(m, [...(byMonth.get(m) ?? []), t])
  }
  return [...byMonth.keys()].sort().map(month => {
    const r = leakReport(byMonth.get(month)!, o)
    const cost = { reentry: 0, loss_streak: 0, past_limit: 0, late: 0, blocked: 0, big_loss: 0, outside_window: 0 } as Record<LeakKey, number>
    for (const l of r.leaks) cost[l.key] = l.cost
    return {
      month, trades: r.summary.count, net: r.summary.netPnl, winRate: r.summary.winRate,
      avgWin: r.summary.avgWin, avgLoss: r.summary.avgLoss, cost, daysPastLimit: r.daysPastLimit.days,
    }
  })
}
