// Compare two date ranges side by side (this week vs last, before vs after a rule
// change, ...). Ranges are inclusive and by TRADING day (18:00 ET rollover), like the
// From/To filters everywhere else. Pure and zone-free: "today" is passed in.

import { shiftDateISO, tradingDate } from './risk'
import { mondayOf } from './weekly'
import { breakdownBy } from './breakdown'
import { sessionFor, sessionLabel } from './sessions'

export interface DateRange { from: string; to: string; label: string }

export type ComparePreset = 'week' | 'month' | '30d' | 'split' | 'custom'

export const PRESETS: { value: ComparePreset; label: string }[] = [
  { value: 'week', label: 'This week vs last week' },
  { value: 'month', label: 'This month vs last month' },
  { value: '30d', label: 'Last 30 days vs the 30 before' },
  { value: 'split', label: 'Before vs after a date' },
  { value: 'custom', label: 'Custom ranges' },
]

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthName = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
const lastOfMonth = (iso: string) => {
  const [y, m] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

// A = the newer range, B = the one it's compared against.
export function presetRanges(preset: Exclude<ComparePreset, 'custom' | 'split'>, today: string): { a: DateRange; b: DateRange } {
  if (preset === 'week') {
    const mon = mondayOf(today)
    return {
      a: { from: mon, to: today, label: 'This week (so far)' },
      b: { from: shiftDateISO(mon, -7), to: shiftDateISO(mon, -1), label: 'Last week' },
    }
  }
  if (preset === 'month') {
    const first = `${today.slice(0, 7)}-01`
    const prevLast = shiftDateISO(first, -1)
    return {
      a: { from: first, to: today, label: `${monthName(today)} (so far)` },
      b: { from: `${prevLast.slice(0, 7)}-01`, to: lastOfMonth(prevLast), label: monthName(prevLast) },
    }
  }
  return {
    a: { from: shiftDateISO(today, -29), to: today, label: 'Last 30 days' },
    b: { from: shiftDateISO(today, -59), to: shiftDateISO(today, -30), label: 'The 30 days before' },
  }
}

// "Before vs after": A = the split date onward, B = everything before it.
export function splitRanges(date: string, today: string): { a: DateRange; b: DateRange } {
  return {
    a: { from: date, to: today > date ? today : date, label: `From ${date}` },
    b: { from: '', to: shiftDateISO(date, -1), label: `Before ${date}` },
  }
}

export interface CompareTrade {
  date: string
  time: string | null
  net_pnl: number | null
  gross_pnl?: number | null
  fees?: number | null
  side?: string | null
  symbol?: string | null
  session?: string | null
}

export function inRange<T extends { date: string; time: string | null }>(trades: T[], r: { from: string; to: string }): T[] {
  return trades.filter(t => {
    const d = tradingDate(t.date, t.time)
    return (!r.from || d >= r.from) && (!r.to || d <= r.to)
  })
}

export interface RangeStats {
  trades: number
  wins: number
  losses: number
  winRate: number | null      // 0..100
  netPnl: number
  grossPnl: number
  fees: number
  avgWin: number | null
  avgLoss: number | null      // negative
  profitFactor: number | null
  expectancy: number | null   // average net per trade
  days: number                // trading days with a closed trade
  greenDays: number
  redDays: number
  avgDay: number | null
  bestDay: number | null
  worstDay: number | null
  maxDrawdown: number         // deepest peak-to-trough on the range's closed-trade equity (≤ 0)
  largestWin: number | null
  largestLoss: number | null
  dailyCurve: { day: number; date: string; pnl: number; cum: number }[]
}

const r2 = (n: number) => Math.round(n * 100) / 100

export function rangeStats<T extends CompareTrade>(trades: T[]): RangeStats {
  const closed = trades.filter(t => t.net_pnl != null)
  const pnls = closed.map(t => t.net_pnl as number)
  const winsP = pnls.filter(p => p > 0)
  const lossP = pnls.filter(p => p < 0)
  const gross = winsP.reduce((s, p) => s + p, 0)
  const lost = -lossP.reduce((s, p) => s + p, 0)
  const net = pnls.reduce((s, p) => s + p, 0)

  const byDay = new Map<string, number>()
  for (const t of closed) {
    const d = tradingDate(t.date, t.time)
    byDay.set(d, (byDay.get(d) ?? 0) + (t.net_pnl as number))
  }
  const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  let cum = 0
  const dailyCurve = days.map(([date, pnl], i) => { cum += pnl; return { day: i + 1, date, pnl: r2(pnl), cum: r2(cum) } })
  const dayPnls = days.map(d => d[1])

  // Drawdown on trade-by-trade equity, in time order.
  const ordered = [...closed].sort((a, b) => {
    const ka = `${tradingDate(a.date, a.time)} ${a.date} ${a.time ?? ''}`
    const kb = `${tradingDate(b.date, b.time)} ${b.date} ${b.time ?? ''}`
    return ka < kb ? -1 : ka > kb ? 1 : 0
  })
  let eq = 0, peak = 0, dd = 0
  for (const t of ordered) {
    eq += t.net_pnl as number
    peak = Math.max(peak, eq)
    dd = Math.min(dd, eq - peak)
  }

  return {
    trades: closed.length,
    wins: winsP.length,
    losses: lossP.length,
    winRate: closed.length ? Math.round((winsP.length / closed.length) * 1000) / 10 : null,
    netPnl: r2(net),
    grossPnl: r2(closed.reduce((s, t) => s + (t.gross_pnl ?? t.net_pnl ?? 0), 0)),
    fees: r2(closed.reduce((s, t) => s + (t.fees ?? 0), 0)),
    avgWin: winsP.length ? r2(gross / winsP.length) : null,
    avgLoss: lossP.length ? r2(-lost / lossP.length) : null,
    profitFactor: lost > 0 ? r2(gross / lost) : null,
    expectancy: closed.length ? r2(net / closed.length) : null,
    days: days.length,
    greenDays: dayPnls.filter(p => p > 0).length,
    redDays: dayPnls.filter(p => p < 0).length,
    avgDay: days.length ? r2(net / days.length) : null,
    bestDay: dayPnls.length ? r2(Math.max(...dayPnls)) : null,
    worstDay: dayPnls.length ? r2(Math.min(...dayPnls)) : null,
    maxDrawdown: r2(dd),
    largestWin: winsP.length ? r2(Math.max(...winsP)) : null,
    largestLoss: lossP.length ? r2(Math.min(...lossP)) : null,
    dailyCurve,
  }
}

export interface DiffRow { key: string; label: string; a: number; b: number; aCount: number; bCount: number; delta: number }

// Where did the difference come from? Net P&L per side / session / weekday / symbol in
// A vs B, largest change first.
export function whatChanged<T extends CompareTrade>(a: T[], b: T[], limit = 8): DiffRow[] {
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const dims: { name: string; get: (t: T) => string | null }[] = [
    { name: 'Side', get: t => (t.side === 'long' ? 'Long' : t.side === 'short' ? 'Short' : null) },
    { name: 'Session', get: t => { const s = t.session || sessionFor(t.time, t.date); return s ? sessionLabel(s) : null } },
    { name: 'Weekday', get: t => WEEKDAYS[new Date(`${tradingDate(t.date, t.time)}T12:00:00Z`).getUTCDay()] },
    { name: 'Symbol', get: t => t.symbol?.trim().toUpperCase() || null },
  ]
  const rows: DiffRow[] = []
  for (const d of dims) {
    const ra = new Map(breakdownBy(a.filter(t => t.net_pnl != null), d.get).map(r => [r.key, r]))
    const rb = new Map(breakdownBy(b.filter(t => t.net_pnl != null), d.get).map(r => [r.key, r]))
    // A dimension with one value (one symbol traded) just repeats the total.
    if (new Set([...ra.keys(), ...rb.keys()].filter(k => k !== '')).size < 2) continue
    for (const key of new Set([...ra.keys(), ...rb.keys()])) {
      if (key === '') continue
      const x = ra.get(key), y = rb.get(key)
      const av = x?.netPnl ?? 0, bv = y?.netPnl ?? 0
      rows.push({ key: `${d.name}:${key}`, label: `${d.name}: ${(x ?? y)!.label}`, a: av, b: bv, aCount: x?.count ?? 0, bCount: y?.count ?? 0, delta: r2(av - bv) })
    }
  }
  return rows.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta) || x.label.localeCompare(y.label)).slice(0, limit)
}
