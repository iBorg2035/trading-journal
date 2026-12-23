// The 9-10am ET opening range, live: where MNQ sits against today's 9:00-9:59 high and low,
// and the odds of reaching whichever side hasn't traded yet by 16:00, from the most similar
// past days, at each 15-minute check from 10:15 to 11:30 ET. After 11:30 the card keeps
// the last check's odds and keeps price and the traded sides live until the close.
// The panel is on the Dashboard; app/api/market/orb-live serves it.
//
// The past days come from lib/data/mnqOrbLive.json, written by scripts/export_orb_live.py in
// the "back testing MNQ" project: for every day since May 2021 and every check
// (10:15 ... 11:30), the range's state using only bars before the check, and whether each
// side was reached after it. "Reached" means a bar trades at or beyond the level.
//
// Odds: the K most similar days at the same check, with the same sides already taken,
// nearest in (where price is in the range, how close price has come to that side), in range
// widths. Walk-forward on the last 12 months (10:15-11:30 checks) this beat both a single
// rate and a rate per state (Brier 0.187 vs 0.219 / 0.212), but the middle odds ran high there
// (about 49% predicted, 39% came true; in 2024 the other way), so the panel also shows the
// same match on the last 12 months alone.
// Pure logic: no network or file access, so vitest tests it directly.

import { etToUtc, etMinutes, type Bar } from '@/supabase/functions/market-signals/signal'
import { shiftDateISO } from './risk'

export type { Bar }
export const RANGE_START = 9 * 60
export const RANGE_END = 10 * 60
export const SESSION_END = 16 * 60
export const CHECKS = Array.from({ length: 6 }, (_, i) => 10 * 60 + 15 + 15 * i) // 10:15 ... 11:30
export const LAST_CHECK = CHECKS[CHECKS.length - 1]
export const K_ALL = 50
export const K_RECENT = 25
export const MIN_RANGE_BARS = 55

export interface OrbRows { s: number[]; pos: number[]; nh: number[]; nl: number[]; rh: number[]; rl: number[] }
export interface OrbTable {
  from: string; through: string; dayCount: number
  checks: number[]; days: string[]
  rows: Record<string, OrbRows>
}

// 0 neither side reached since 10:00, 1 only the low, 2 only the high, 3 both.
export type OrbStateCode = 0 | 1 | 2 | 3

export interface OrbState {
  high: number; low: number; width: number; mid: number
  rangeBars: number
  state: OrbStateCode
  price: number // last close before the check (or the last bar, with no check)
  pos: number // (price - low) / width: 0 at the low, 1 at the high
  nearHigh: number // (high - highest high since 10:00) / width; 0 once reached
  nearLow: number // (lowest low since 10:00 - low) / width; 0 once reached
  highAt: number | null // epoch s of the first bar since 10:00 to reach the high
  lowAt: number | null
}

const sec = (day: string, m: number) => etToUtc(day, Math.floor(m / 60), m % 60).getTime() / 1000

// The range from today's 9:00-9:59 bars (null before 9:00).
export function rangeOf(bars: Bar[], day: string): { high: number; low: number; bars: number } | null {
  const a = sec(day, RANGE_START), b = sec(day, RANGE_END)
  let h = -Infinity, l = Infinity, n = 0
  for (const [t, , bh, bl] of bars) if (t >= a && t < b) { n++; if (bh > h) h = bh; if (bl < l) l = bl }
  return n ? { high: h, low: l, bars: n } : null
}

// The range's state using bars from 10:00 up to (not including) `check` minutes ET, or up to
// 16:00 when `check` is null. Null until the range is complete or when no bar is in the window.
export function stateAt(bars: Bar[], day: string, check: number | null): OrbState | null {
  const r = rangeOf(bars, day)
  if (!r || r.high <= r.low) return null
  const from = sec(day, RANGE_END), to = sec(day, check ?? SESSION_END)
  const width = r.high - r.low
  let hh = -Infinity, ll = Infinity, highAt: number | null = null, lowAt: number | null = null
  let price: number | null = null, last = -Infinity
  for (const [t, , h, l, c] of bars) {
    if (t < from || t >= to) continue
    if (h > hh) hh = h
    if (l < ll) ll = l
    if (h >= r.high && (highAt === null || t < highAt)) highAt = t
    if (l <= r.low && (lowAt === null || t < lowAt)) lowAt = t
    if (t > last) { last = t; price = c }
  }
  if (price === null) return null
  const hiHit = highAt !== null, loHit = lowAt !== null
  return {
    high: r.high, low: r.low, width, mid: (r.high + r.low) / 2, rangeBars: r.bars,
    state: ((loHit ? 1 : 0) + (hiHit ? 2 : 0)) as OrbStateCode,
    price, pos: (price - r.low) / width,
    nearHigh: hiHit ? 0 : (r.high - hh) / width,
    nearLow: loHit ? 0 : (ll - r.low) / width,
    highAt, lowAt,
  }
}

// The latest check whose bars are all in: the bar just before it (check - 1 minute) has arrived.
export function latestCheck(lastBarT: number, day: string): number | null {
  let best: number | null = null
  for (const c of CHECKS) if (sec(day, c - 1) <= lastBarT) best = c
  return best
}

export interface Odds {
  pct: number; hits: number; n: number // the K_ALL most similar days, all history
  recentPct: number | null; recentHits: number; recentN: number // the K_RECENT most similar in the last 12 months
  basePct: number; baseN: number // every day at this check with the same sides taken
}

const h100 = (x: number) => Math.round(x * 100)

// Odds of reaching `side` after `check`, from the most similar past days (ties go to the earlier day).
export function nearestOdds(table: OrbTable, check: number, side: 'high' | 'low', st: OrbState, today: string): Odds | null {
  const R = table.rows[String(check)]
  if (!R) return null
  if ((side === 'high' && st.state >= 2) || (side === 'low' && (st.state === 1 || st.state === 3))) return null
  const near = side === 'high' ? R.nh : R.nl
  const res = side === 'high' ? R.rh : R.rl
  const p = h100(st.pos), q = h100(side === 'high' ? st.nearHigh : st.nearLow)
  const cutoff = shiftDateISO(today, -365)
  const all: { i: number; d: number }[] = []
  for (let i = 0; i < R.s.length; i++) {
    if (R.s[i] !== st.state || table.days[i] >= today) continue
    all.push({ i, d: (R.pos[i] - p) ** 2 + (near[i] - q) ** 2 })
  }
  if (!all.length) return null
  const byDist = (a: { i: number; d: number }, b: { i: number; d: number }) => a.d - b.d || a.i - b.i
  const sum = (xs: { i: number }[]) => xs.reduce((s, x) => s + res[x.i], 0)
  const nn = [...all].sort(byDist).slice(0, K_ALL)
  const recent = all.filter(x => table.days[x.i] > cutoff).sort(byDist).slice(0, K_RECENT)
  const hits = sum(nn), rh = sum(recent), base = sum(all)
  return {
    pct: (100 * hits) / nn.length, hits, n: nn.length,
    recentPct: recent.length ? (100 * rh) / recent.length : null, recentHits: rh, recentN: recent.length,
    basePct: (100 * base) / all.length, baseN: all.length,
  }
}

export type OrbPhase = 'before' | 'forming' | 'waiting' | 'live' | 'closed' | 'no-data'

export interface OrbView {
  phase: OrbPhase
  day: string
  lastBar: number | null // epoch s of the newest bar
  price: number | null // its close
  range: { high: number; low: number; mid: number; width: number; bars: number } | null
  state: OrbState | null // as of the latest check (live), the newest bar (waiting) or 16:00 (closed)
  latest: OrbState | null // as of the newest bar: which sides have traded by now
  check: number | null // minutes ET the odds are as of
  odds: { high: Odds | null; low: Odds | null }
  close: number | null // the 15:59 close, once closed
  table: { from: string; through: string; dayCount: number }
}

/** Everything the panel shows for `day` given today's bars so far and the time now (epoch s). */
export function orbView(bars: Bar[], day: string, now: number, table: OrbTable): OrbView {
  const sorted = [...bars].sort((a, b) => a[0] - b[0])
  const lastBar = sorted.length ? sorted[sorted.length - 1][0] : null
  const price = sorted.length ? sorted[sorted.length - 1][4] : null
  const r = rangeOf(sorted, day)
  const base: OrbView = {
    phase: 'no-data', day, lastBar, price, check: null, state: null, latest: null, close: null,
    range: r ? { high: r.high, low: r.low, mid: (r.high + r.low) / 2, width: r.high - r.low, bars: r.bars } : null,
    odds: { high: null, low: null },
    table: { from: table.from, through: table.through, dayCount: table.dayCount },
  }
  const nowMin = etMinutes(new Date(now * 1000))
  if (now < sec(day, RANGE_START)) return { ...base, phase: 'before' }
  if (!r) return base
  if (lastBar === null || lastBar < sec(day, RANGE_END - 1)) return { ...base, phase: 'forming' }
  if (r.bars < MIN_RANGE_BARS) return base // holiday or a hole in the data: no odds
  const closed = lastBar >= sec(day, SESSION_END - 1) || nowMin >= SESSION_END + 15
  if (closed) {
    const sessionBars = sorted.filter(b => b[0] < sec(day, SESSION_END))
    const close = sessionBars.length ? sessionBars[sessionBars.length - 1][4] : null
    const st = stateAt(sorted, day, null)
    return { ...base, phase: 'closed', state: st, latest: st, close }
  }
  const check = latestCheck(lastBar, day)
  const latest = stateAt(sorted, day, null)
  if (check === null) return { ...base, phase: 'waiting', state: latest, latest }
  const st = stateAt(sorted, day, check)
  if (!st) return { ...base, phase: 'waiting', latest }
  return {
    ...base, phase: 'live', check, state: st, latest,
    odds: { high: nearestOdds(table, check, 'high', st, day), low: nearestOdds(table, check, 'low', st, day) },
  }
}

export const clockET = (m: number) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')}`
export const clockOf = (t: number) => clockET(etMinutes(new Date(t * 1000)))
