// "What are my odds on this account?" — a Monte Carlo of the account's own future,
// built from the trader's real daily results: each simulated day draws one of the
// historical daily P&Ls at random, then the account's rules are applied as the Risk
// page tracks them (trailing floor off the high-water mark, the optional lock at
// start + offset, the profit target). Days are used as they happened — NOT capped at
// the daily loss limit: real days already show whether the limit held (the journal
// has -$1,000 days on accounts with a $600 limit), and capping them would flatter
// the odds.
//
// Daily closes only: an intraday-trailing firm (Apex) also trails peaks INSIDE the
// day, so real odds of busting are somewhat worse than shown — the UI says so.

import { tradingDate } from './risk'

export interface OddsInput {
  balance: number            // current equity
  highWaterMark: number
  trailing: number | null    // trailing drawdown size; null = no trailing rule
  locksAtInitial: boolean
  lockAt: number             // where the floor stops trailing (start + offset)
  floor: number | null       // current floor (null = no trailing rule)
  target: number | null      // equity that passes / reaches the goal; null = none
  days: number[]             // historical daily P&L sample
  horizon: number            // trading days to simulate
  runs?: number
  seed?: number
}

export interface OddsResult {
  runs: number
  horizon: number
  pass: number               // 0..1 reached the target first
  bust: number               // 0..1 hit the floor first
  neither: number            // 0..1 still alive, target not reached, at the horizon
  medianDaysToPass: number | null
  medianDaysToBust: number | null
}

// Small, fast, seeded PRNG (mulberry32) — same input, same odds, every render.
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const median = (xs: number[]) => {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor((s.length - 1) / 2)]
}

export function simulateOdds(i: OddsInput): OddsResult | null {
  const days = i.days.filter(Number.isFinite)
  if (days.length === 0 || i.horizon < 1) return null
  const runs = i.runs ?? 4000
  const rand = rng(i.seed ?? 20261124)
  const toPass: number[] = []
  const toBust: number[] = []
  for (let r = 0; r < runs; r++) {
    let bal = i.balance
    let hwm = i.highWaterMark
    let floor = i.floor
    for (let d = 1; d <= i.horizon; d++) {
      bal += days[Math.floor(rand() * days.length)]
      if (floor != null && bal <= floor) { toBust.push(d); break }
      if (i.trailing != null) {
        hwm = Math.max(hwm, bal)
        const raw = hwm - i.trailing
        floor = i.locksAtInitial ? Math.min(raw, i.lockAt) : raw
      }
      if (i.target != null && bal >= i.target) { toPass.push(d); break }
    }
  }
  return {
    runs,
    horizon: i.horizon,
    pass: toPass.length / runs,
    bust: toBust.length / runs,
    neither: (runs - toPass.length - toBust.length) / runs,
    medianDaysToPass: median(toPass),
    medianDaysToBust: median(toBust),
  }
}

// Net P&L per trading day (18:00 ET rollover), closed trades only.
export function dailyPnls(trades: { date: string; time: string | null; net_pnl: number | null }[]): number[] {
  const byDay = new Map<string, number>()
  for (const t of trades) {
    if (t.net_pnl == null) continue
    const d = tradingDate(t.date, t.time)
    byDay.set(d, (byDay.get(d) ?? 0) + t.net_pnl)
  }
  return [...byDay.values()].map(v => Math.round(v * 100) / 100)
}

// Weekdays from `from` (exclusive) to `to` (inclusive), both YYYY-MM-DD.
export function weekdaysBetween(from: string, to: string): number {
  let n = 0
  const d = new Date(`${from}T12:00:00Z`)
  const end = new Date(`${to}T12:00:00Z`)
  while (d < end) {
    d.setUTCDate(d.getUTCDate() + 1)
    const dow = d.getUTCDay()
    if (dow !== 0 && dow !== 6) n++
  }
  return n
}
