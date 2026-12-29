// Replay helpers: 1-minute bars from market_days, timeframe aggregation, US-Eastern
// time handling, fills, and the reference levels (prior day, sessions) the chart draws.
// Bars are [epochSecondsUTC, open, high, low, close, volume]; a trading day D runs
// 18:00 ET on D-1 to 17:00 ET on D.

import { londonOpens } from './sessions'

export type Bar = [number, number, number, number, number, number]

export interface Candle { time: number; open: number; high: number; low: number; close: number }

const TZ = 'America/New_York'

// --- US-Eastern time ---------------------------------------------------------------
const etParts = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})
const offsetCache = new Map<number, number>()

// Seconds to ADD to a UTC epoch to get the same wall-clock reading in New York.
// Cached per UTC hour (DST changes on the hour).
export function etOffsetSec(t: number): number {
  const hour = Math.floor(t / 3600)
  const hit = offsetCache.get(hour)
  if (hit !== undefined) return hit
  const p = Object.fromEntries(etParts.formatToParts(new Date(hour * 3600 * 1000)).map(x => [x.type, x.value]))
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) / 1000
  const off = asUtc - hour * 3600
  offsetCache.set(hour, off)
  return off
}

// "HH:MM" in ET for an epoch.
export function etHHMM(t: number): string {
  const d = new Date((t + etOffsetSec(t)) * 1000)
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

// "YYYY-MM-DD" calendar date in ET for an epoch.
export function etYMD(t: number): string {
  return new Date((t + etOffsetSec(t)) * 1000).toISOString().slice(0, 10)
}

// ET wall clock (date + "HH:MM[:SS]") -> UTC epoch seconds.
export function etToEpoch(ymd: string, hhmm: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  const [hh, mm, ss] = hhmm.split(':').map(Number)
  const guess = Date.UTC(y, m - 1, d, hh, mm, ss || 0) / 1000
  let t = guess - etOffsetSec(guess)
  t = guess - etOffsetSec(t) // settle DST edges
  return t
}

export const londonOpen = (ymd: string) => etToEpoch(ymd, londonOpens(ymd))

export function addDaysYMD(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// --- Aggregation --------------------------------------------------------------------
// 1m bars up to and including `cursor` -> candles of `tfMin` minutes. The last candle
// may be partial (built only from revealed minutes), exactly as it would look live.
// Buckets align to the ET clock (e.g. 09:30, 09:35 on 5m).
export function aggregate(bars: Bar[], tfMin: number, cursor = Infinity): Candle[] {
  const out: Candle[] = []
  const step = tfMin * 60
  let cur: Candle | null = null
  for (const [t, o, h, l, c] of bars) {
    if (t > cursor) break
    const local = t + etOffsetSec(t)
    const bucketLocal = local - (local % step)
    const bucket = bucketLocal - etOffsetSec(t) // back to UTC
    if (!cur || cur.time !== bucket) {
      if (cur) out.push(cur)
      cur = { time: bucket, open: o, high: h, low: l, close: c }
    } else {
      cur.high = Math.max(cur.high, h); cur.low = Math.min(cur.low, l); cur.close = c
    }
  }
  if (cur) out.push(cur)
  return out
}

// --- Fills ----------------------------------------------------------------------------
// When was a price actually traded? TradingView stamps a limit-order entry at the
// signal bar; the fill comes when price reaches the limit. Search forward from the
// stamped time (within `maxMin` minutes) for the first 1m bar whose range contains it.
export function firstTouch(bars: Bar[], price: number, from: number, maxMin = 240): number | null {
  for (const [t, , h, l] of bars) {
    if (t < from - 59) continue
    if (t > from + maxMin * 60) break
    if (l <= price && price <= h) return t
  }
  return null
}

// --- Reference levels -------------------------------------------------------------
export interface Level { key: string; label: string; price: number; color: string; knownAt: number }

function hl(bars: Bar[], from: number, to: number): [number, number] | null {
  let hi = -Infinity, lo = Infinity
  for (const [t, , h, l] of bars) {
    if (t < from) continue
    if (t >= to) break
    if (h > hi) hi = h
    if (l < lo) lo = l
  }
  return hi === -Infinity ? null : [hi, lo]
}

// Levels an ICT/MNQ trader marks, each with the time it becomes KNOWN — the chart
// only draws a level once the cursor has passed that time, so nothing leaks the future.
export function referenceLevels(day: string, bars: Bar[], prev: Bar[]): Level[] {
  const out: Level[] = []
  const prevDay = prev.length ? etYMD(prev[prev.length - 1][0]) : null
  const dayStart = etToEpoch(addDaysYMD(day, -1), '18:00')
  // Prior RTH session (09:30-16:00 ET of the previous trading day).
  if (prevDay) {
    const r = hl(prev, etToEpoch(prevDay, '09:30'), etToEpoch(prevDay, '16:00'))
    if (r) {
      out.push({ key: 'pdh', label: 'PDH', price: r[0], color: '#a78bfa', knownAt: dayStart })
      out.push({ key: 'pdl', label: 'PDL', price: r[1], color: '#a78bfa', knownAt: dayStart })
    }
    const close = [...prev].reverse().find(b => b[0] < etToEpoch(prevDay, '16:00'))
    if (close) out.push({ key: 'pdc', label: 'Prior close', price: close[4], color: '#94a3b8', knownAt: dayStart })
  }
  const midnight = etToEpoch(day, '00:00')
  const mo = bars.find(b => b[0] >= midnight)
  if (mo && mo[0] < midnight + 600) out.push({ key: 'mo', label: 'Midnight open', price: mo[1], color: '#f59e0b', knownAt: mo[0] })
  // Asia runs until London opens; London is its first four hours, the same window as the London lines on the TradingView indicator.
  const ldnOpen = londonOpen(day), ldnEnd = ldnOpen + 4 * 3600
  const asia = hl(bars, dayStart, ldnOpen)
  if (asia) {
    out.push({ key: 'ash', label: 'Asia H', price: asia[0], color: '#38bdf8', knownAt: ldnOpen })
    out.push({ key: 'asl', label: 'Asia L', price: asia[1], color: '#38bdf8', knownAt: ldnOpen })
  }
  const london = hl(bars, ldnOpen, ldnEnd)
  if (london) {
    out.push({ key: 'lnh', label: 'London H', price: london[0], color: '#34d399', knownAt: ldnEnd })
    out.push({ key: 'lnl', label: 'London L', price: london[1], color: '#34d399', knownAt: ldnEnd })
  }
  const on = hl(bars, dayStart, etToEpoch(day, '09:30'))
  if (on) {
    out.push({ key: 'onh', label: 'ON high', price: on[0], color: '#f472b6', knownAt: etToEpoch(day, '09:30') })
    out.push({ key: 'onl', label: 'ON low', price: on[1], color: '#f472b6', knownAt: etToEpoch(day, '09:30') })
  }
  return out
}

// Practice-mode starting points (ET) for a trading day.
export const PRACTICE_STARTS: { key: string; label: string; at: (day: string) => number }[] = [
  { key: 'asia', label: 'Asia 18:00', at: d => etToEpoch(addDaysYMD(d, -1), '18:00') },
  { key: 'london', label: 'London open', at: londonOpen },
  { key: 'ny_pre', label: 'NY Pre-open 07:00', at: d => etToEpoch(d, '07:00') },
  { key: 'ny_am', label: 'NY Open 09:30', at: d => etToEpoch(d, '09:30') },
]
