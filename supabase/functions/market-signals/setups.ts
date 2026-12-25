// The stat hunt's hits that can be known by 11:00 ET (plus the user's picks), checked
// live by the market-signals Edge Function every 15 minutes from 5:00 to 11:00 ET on weekdays.
// Pure logic (no Deno or network APIs): vitest tests it and the web app imports the
// setups' wording and numbers from here.
//
// Each definition mirrors its backtest script in the "back testing MNQ" project
// (findings/random-stats.md; scripts/random_stats/findings.py lists them all):
// 20-day averages are over the 20 trading days before the day in question, counting
// only full sessions (380+ of 390 minutes) and needing 15 of them; "yesterday" is the
// last day before today that had regular-hours bars. Hit 6 (quiet lunch) is known at
// 13:00, after the window, so it isn't checked. Picks are stats the user asked to track
// that miss the 75% bar (findings/random-stats.md, "Picks").

import {
  addDays, baselines, etMinutes, etToUtc, evaluate, overnightReady, quietLines,
  dayStats, FULL_RTH_BARS, MIN_DAYS, WINDOW_DAYS,
  type AlertLines, type Bar, type DayStats, type SignalRow,
} from './signal.ts'

export type SetupId =
  | 'big_day_smaller' | 'quiet_day_bigger' | 'overnight_took_high' | 'quiet_overnight'
  | 'open_outside_range' | 'open_above_pdh' | 'other_side_holds' | 'quiet_first_hour' | 'trend_from_open'
  | 'gap_given_back'

export interface SetupStats {
  recentPct: number; recentN: number // last 12 months: how often, on how many setup days
  allPct: number; allN: number // all history (since May 2021)
  basePct: number // the same outcome on other days (all history)
}

export interface SetupMeta {
  id: SetupId
  hit: number // number in findings/random-stats.md (Hit N, or Pick N when `pick`)
  pick?: boolean // asked for by the user, under the 75% bar
  findingId: string // id on the Stats tab's Findings view (lib/data/mnqFindings.json)
  badge: string // short label for the Calendar
  title: string
  when: string // when the check can decide it
  event: [[number, number], [number, number]] // the calendar invite's ET window
  stats: SetupStats
  advice: string
}

// Numbers from scripts/export_findings.py (a test checks them against mnqFindings.json).
export const SETUPS: SetupMeta[] = [
  {
    id: 'big_day_smaller', hit: 2, findingId: 'big-day-smaller', badge: 'Big day → smaller',
    title: 'Huge day yesterday → today is smaller', when: 'at 5:00 ET, from yesterday\'s range',
    event: [[9, 30], [16, 0]],
    stats: { recentPct: 88.2, recentN: 34, allPct: 91.1, allN: 169, basePct: 44.4 },
    advice: 'Don\'t expect a repeat: size targets off a normal day, not yesterday\'s range, and doubt follow-through past yesterday\'s extremes. Today is still above its average about half the time.',
  },
  {
    id: 'quiet_day_bigger', hit: 8, findingId: 'quiet-day-bigger', badge: 'Quiet day → bigger',
    title: 'Quiet day yesterday → today is bigger', when: 'at 5:00 ET, from yesterday\'s range',
    event: [[9, 30], [16, 0]],
    stats: { recentPct: 76.8, recentN: 56, allPct: 80.8, allN: 328, basePct: 39.6 },
    advice: 'Don\'t size targets or stops off yesterday\'s narrow range. Expect more room than yesterday, but plan for a normal-to-below-normal day, not a breakout day.',
  },
  {
    id: 'overnight_took_high', hit: 7, findingId: 'overnight-took-high', badge: 'ON took high',
    title: 'Overnight took yesterday\'s high → regular hours trade above it too', when: 'as soon as the overnight trades above yesterday\'s high (checked from 5:00 ET until the open)',
    event: [[9, 30], [16, 0]],
    stats: { recentPct: 87.0, recentN: 115, allPct: 86.2, allN: 588, basePct: 28.5 },
    advice: 'Expect regular hours to get back above yesterday\'s high: a target for longs, or a level for a second test. Against days that open just as close to the high it\'s 91% vs 70%.',
  },
  {
    id: 'quiet_overnight', hit: 1, findingId: 'quiet-overnight', badge: 'Quiet',
    title: 'Quiet overnight → smaller day', when: 'at about 9:45 ET, once the overnight up to 9:29 is in',
    event: [[9, 30], [16, 0]],
    stats: { recentPct: 83.3, recentN: 36, allPct: 78.0, allN: 245, basePct: 52.6 },
    advice: 'Take profits sooner, keep targets inside a normal day, and be more doubtful about holding breakouts. It says nothing about direction.',
  },
  {
    id: 'open_outside_range', hit: 5, findingId: 'open-outside-range', badge: 'Open outside',
    title: 'Open outside yesterday\'s range → close stays on that side', when: 'at about 9:45 ET, from the 9:30 open',
    event: [[9, 30], [16, 0]],
    stats: { recentPct: 86.8, recentN: 106, allPct: 79.9, allN: 522, basePct: 62.9 },
    advice: 'Lean with the gap side for the day; don\'t count on a round trip back through yesterday\'s close.',
  },
  {
    id: 'open_above_pdh', hit: 1, pick: true, findingId: 'open-above-pdh-close-above', badge: 'Open > PDH',
    title: 'Open above yesterday\'s high → close above it', when: 'at about 9:45 ET, from the 9:30 open',
    event: [[9, 30], [16, 0]],
    stats: { recentPct: 74.1, recentN: 54, allPct: 70.5, allN: 308, basePct: 60.1 },
    advice: 'Lean on yesterday\'s high as support for the day: a close back under it happens about 3 days in 10. This one is under the 75% bar; it\'s tracked because you asked for it.',
  },
  {
    id: 'other_side_holds', hit: 9, findingId: 'pdh-pdl-other-side-holds', badge: 'Other side holds',
    title: 'Yesterday\'s high or low taken → the other side holds', when: 'as soon as 9:30–16:00 trades beyond yesterday\'s high or low (until 10:45)',
    event: [[9, 30], [16, 0]],
    stats: { recentPct: 89.3, recentN: 197, allPct: 88.6, allN: 1025, basePct: 50.5 },
    advice: 'Treat the other side of yesterday\'s range as out of reach today: don\'t target it, and don\'t fade the break expecting a swing all the way across.',
  },
  {
    id: 'quiet_first_hour', hit: 3, findingId: 'quiet-first-hour', badge: 'Quiet 1st hour',
    title: 'Quiet first hour → below-average day', when: 'at about 10:45 ET, once the 9:30-10:30 hour is in',
    event: [[10, 30], [16, 0]],
    stats: { recentPct: 89.8, recentN: 49, allPct: 83.7, allN: 295, basePct: 49.9 },
    advice: 'Expect a below-average day, roughly twice the first hour in total. Fade extremes rather than chase them.',
  },
  {
    id: 'trend_from_open', hit: 4, findingId: 'trend-from-open', badge: 'Trend holds',
    title: 'Big move by 10:30 holds into the close', when: 'at about 10:45 ET, from the 10:29 price',
    event: [[10, 30], [16, 0]],
    stats: { recentPct: 96.2, recentN: 53, allPct: 92.3, allN: 235, basePct: 70.0 },
    advice: 'Don\'t fade it back through the open: trade with that side, or at least don\'t aim targets past the open.',
  },
  {
    id: 'gap_given_back', hit: 2, pick: true, findingId: 'gap-given-back', badge: 'Gap given back',
    title: 'Gap given back by 10:30 → the close stays on the gap-fill side', when: 'at about 10:45 ET, from the 10:29 price',
    event: [[10, 30], [16, 0]],
    stats: { recentPct: 55.6, recentN: 9, allPct: 65.2, allN: 69, basePct: 13.5 },
    advice: 'Hit 5 and Pick 1 are off for today. Treat yesterday\'s close as a ceiling after a gap up (a floor after a gap down) until price takes it back. This one is under the 75% bar; it\'s tracked because you asked for it.',
  },
]
export const SETUP_IDS = SETUPS.map(s => s.id)
export const setupMeta = (id: string): SetupMeta | undefined => SETUPS.find(s => s.id === id)
export const setupLabel = (m: SetupMeta) => `${m.pick ? 'Pick' : 'Hit'} ${m.hit}`

// ---- Contract switches ----

// MNQ moves to a new contract each quarter, and the price feed switches without saying so,
// about 275-300 points apart. The day after, "yesterday's high, low or close" can be the old
// contract's. All 23 switches from June 2021 to December 2026 fell between the Friday before
// expiry week and the Monday after it (expiry is the third Friday of March, June, September
// and December), so signals that use yesterday's levels are paused for those days. So are the
// ones that use yesterday's range: the feed can switch in the middle of a session, which cuts
// or stretches that day's range (on Dec 14, 2026 it read 534 points instead of about 760).
export function rollWindow(day: string): { from: string; to: string } | null {
  const [y, m] = day.split('-').map(Number)
  if (m % 3 !== 0) return null
  const dow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay()
  const expiry = addDays(`${day.slice(0, 8)}01`, ((5 - dow + 7) % 7) + 14)
  const from = addDays(expiry, -7), to = addDays(expiry, 3)
  return day >= from && day <= to ? { from, to } : null
}
export const inRollWindow = (day: string): boolean => rollWindow(day) !== null

export const USES_YESTERDAY_LEVELS: readonly SetupId[] =
  ['overnight_took_high', 'open_outside_range', 'open_above_pdh', 'other_side_holds', 'gap_given_back']
export const USES_YESTERDAY_RANGE: readonly SetupId[] = ['big_day_smaller', 'quiet_day_bigger']

const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
/** Why `id` is paused on `day` (null when it isn't). */
export function pausedReason(id: SetupId, day: string): string | null {
  const what = USES_YESTERDAY_LEVELS.includes(id) ? 'levels' : USES_YESTERDAY_RANGE.includes(id) ? 'range' : null
  const w = what && rollWindow(day)
  return w ? `paused ${shortDay(w.from)} to ${shortDay(w.to)}: MNQ is switching contracts, so yesterday's ${what} in the price feed can be off by about 300 points` : null
}

export const BIG_DAY_RATIO = 1.5
export const QUIET_DAY_RATIO = 0.7
export const QUIET_FIRST_HOUR_RATIO = 0.7
export const TREND_RATIO = 0.5

// ---- Day figures ----

export interface DayDetail extends DayStats {
  onHigh: number | null // overnight 18:00 (day before) -> 9:29
  onLow: number | null
  open: number | null // the first regular-hours bar's open
  openT: number | null // its time (epoch s)
  high: number | null // 9:30-15:59
  low: number | null
  close: number | null
  fhRange: number | null // 9:30-10:29
  fhLast: number | null // time of the last bar before 10:30
  p1030: number | null // close of the last bar before 10:30
  rth: [number, number, number][] // regular-hours bars before 10:45 as [time, high, low], in time order
  rthLast: number | null // time of the last regular-hours bar
}

export function dayDetail(day: string, bars: Bar[]): DayDetail {
  const base = dayStats(day, bars)
  const start = etToUtc(addDays(day, -1), 18, 0).getTime() / 1000
  const open = etToUtc(day, 9, 30).getTime() / 1000
  const h1030 = etToUtc(day, 10, 30).getTime() / 1000
  const close = etToUtc(day, 16, 0).getTime() / 1000
  let oh = -Infinity, ol = Infinity
  let o: number | null = null, oT: number | null = null, c: number | null = null, cT = -Infinity
  let rh = -Infinity, rl = Infinity, fh = -Infinity, fl = Infinity
  let fhLast: number | null = null, p1030: number | null = null
  const h1045 = etToUtc(day, 10, 45).getTime() / 1000
  const rth: [number, number, number][] = []
  for (const [t, bo, h, l, bc] of bars) {
    if (t >= start && t < open) {
      if (h > oh) oh = h
      if (l < ol) ol = l
    } else if (t >= open && t < close) {
      if (oT === null || t < oT) { oT = t; o = bo }
      if (t > cT) { cT = t; c = bc }
      if (h > rh) rh = h
      if (l < rl) rl = l
      if (t < h1045) rth.push([t, h, l])
      if (t < h1030) {
        if (h > fh) fh = h
        if (l < fl) fl = l
        if (fhLast === null || t > fhLast) { fhLast = t; p1030 = bc }
      }
    }
  }
  return {
    ...base,
    onHigh: base.onBars ? oh : null, onLow: base.onBars ? ol : null,
    open: o, openT: oT,
    high: base.rthBars ? rh : null, low: base.rthBars ? rl : null, close: c,
    fhRange: fhLast !== null ? fh - fl : null, fhLast, p1030,
    rth: rth.sort((a, b) => a[0] - b[0]), rthLast: base.rthBars ? cT : null,
  }
}

// 20-day average of `f` over full sessions, as in the backtests (null below 15 days).
function avg20(history: DayDetail[], f: (d: DayDetail) => number | null): number | null {
  const win = history.filter(d => d.rthBars > 0).sort((a, b) => a.day.localeCompare(b.day)).slice(-WINDOW_DAYS)
  const vals = win.filter(d => d.rthBars >= FULL_RTH_BARS).map(f).filter((v): v is number => v !== null)
  return vals.length >= MIN_DAYS ? vals.reduce((a, b) => a + b, 0) / vals.length : null
}

// ---- The check ----

export type SetupDetail = Record<string, string | number | null | undefined | (string | null)[]>

export type SetupOutcome =
  | { id: SetupId; state: 'pending'; reason: string } // not knowable yet
  | { id: SetupId; state: 'skipped'; reason: string } // can't be decided today (data)
  | { id: SetupId; state: 'decided'; triggered: boolean; value: number; baseline: number; ratio: number; detail: SetupDetail }

const hhmm = (day: string, h: number, m: number) => etToUtc(day, h, m).getTime() / 1000

// Has the first hour (through the 10:29 bar) arrived? From 10:55 a missing last
// minute or so is tolerated, so one dropped bar can't stall the day.
export function firstHourReady(today: DayDetail, day: string, now: Date): boolean {
  if (today.fhLast === null) return false
  if (today.fhLast >= hhmm(day, 10, 29)) return true
  return etMinutes(now) >= 10 * 60 + 55 && today.fhLast >= hhmm(day, 10, 25)
}

/**
 * Every setup's state for `day` at `now`. `today` holds today's bars so far (18:00 the
 * day before onward); `history` the trading days before today (any order).
 */
export function evaluateSetups(day: string, today: DayDetail, history: DayDetail[], now: Date): SetupOutcome[] {
  const hist = history.filter(d => d.day < day).sort((a, b) => a.day.localeCompare(b.day))
  const prev = [...hist].reverse().find(d => d.rthBars > 0) ?? null
  const rthAvg = avg20(hist, d => d.rthRange)
  const fhAvg = avg20(hist, d => d.fhRange)
  const out: SetupOutcome[] = []
  const decided = (id: SetupId, triggered: boolean, value: number, baseline: number, ratio: number, detail: SetupDetail) =>
    out.push({ id, state: 'decided', triggered, value, baseline, ratio, detail })

  // Setups built on yesterday's session need it to be recent and complete.
  const prevProblem = !prev ? 'no earlier trading day stored'
    : prev.day < addDays(day, -6) ? `yesterday's bars are missing (last stored day ${prev.day})`
      : prev.rthBars < FULL_RTH_BARS ? `yesterday (${prev.day}) was a short session` : null
  // They are also paused around contract switches.
  const levelProblem = pausedReason('open_outside_range', day) ?? prevProblem
  const rangeProblem = pausedReason('big_day_smaller', day) ?? prevProblem

  // Hits 2 and 8: yesterday's range against ITS 20-day average.
  {
    const prevAvg = prev ? avg20(hist.filter(d => d.day < prev.day), d => d.rthRange) : null
    for (const id of ['big_day_smaller', 'quiet_day_bigger'] as const) {
      if (rangeProblem) out.push({ id, state: 'skipped', reason: rangeProblem })
      else if (prevAvg === null) out.push({ id, state: 'skipped', reason: 'fewer than 15 full days in the 20 before yesterday' })
      else {
        const ratio = prev!.rthRange! / prevAvg
        const triggered = id === 'big_day_smaller' ? ratio >= BIG_DAY_RATIO : ratio <= QUIET_DAY_RATIO
        decided(id, triggered, prev!.rthRange!, prevAvg, ratio, { prevDay: prev!.day })
      }
    }
  }

  // Hit 7: the overnight trades above yesterday's 9:30-16:00 high, whenever it happens.
  {
    const id = 'overnight_took_high'
    if (levelProblem) out.push({ id, state: 'skipped', reason: levelProblem })
    else if (today.onHigh !== null && today.onHigh > prev!.high!) {
      decided(id, true, today.onHigh, prev!.high!, rthAvg ? (today.onHigh - prev!.high!) / rthAvg : 0,
        { prevDay: prev!.day, rthAvg })
    } else if (overnightReady(today, day, now)) {
      decided(id, false, today.onHigh ?? 0, prev!.high!, 0, { prevDay: prev!.day })
    } else {
      out.push({ id, state: 'pending', reason: `watching for a trade above yesterday's high (${prev!.high})` })
    }
  }

  // Hit 1: quiet overnight (signal.ts, unchanged).
  {
    const id = 'quiet_overnight'
    if (!overnightReady(today, day, now)) out.push({ id, state: 'pending', reason: 'waiting for the 9:29 bar' })
    else {
      const base = baselines(hist)
      const ev = evaluate(today, base)
      if (!ev.ok) out.push({ id, state: 'skipped', reason: ev.reason })
      else {
        decided(id, ev.triggered, ev.onRange, ev.onAvg, ev.ratio,
          { rthAvg: ev.rthAvg, typicalRange: ev.typicalRange, onBars: ev.onBars, window: [base.from, base.to] })
      }
    }
  }

  // Hit 5: the 9:30 open beyond yesterday's high or low.
  {
    const id = 'open_outside_range'
    if (levelProblem) out.push({ id, state: 'skipped', reason: levelProblem })
    else if (today.openT === null || today.open === null) out.push({ id, state: 'pending', reason: 'waiting for the 9:30 open' })
    else if (today.openT > hhmm(day, 9, 34)) out.push({ id, state: 'skipped', reason: 'the 9:30 bar is missing' })
    else {
      const above = today.open > prev!.high!, below = today.open < prev!.low!
      const level = below ? prev!.low! : prev!.high!
      decided(id, above || below, today.open, level, rthAvg ? Math.abs(today.open - level) / rthAvg : 0, {
        side: above ? 'above' : below ? 'below' : 'inside', prevDay: prev!.day,
        prevHigh: prev!.high, prevLow: prev!.low, prevClose: prev!.close,
      })
    }
  }

  // Pick 1: the 9:30 open above yesterday's high.
  {
    const id = 'open_above_pdh'
    if (levelProblem) out.push({ id, state: 'skipped', reason: levelProblem })
    else if (today.openT === null || today.open === null) out.push({ id, state: 'pending', reason: 'waiting for the 9:30 open' })
    else if (today.openT > hhmm(day, 9, 34)) out.push({ id, state: 'skipped', reason: 'the 9:30 bar is missing' })
    else {
      decided(id, today.open > prev!.high!, today.open, prev!.high!, rthAvg ? (today.open - prev!.high!) / rthAvg : 0,
        { prevDay: prev!.day, prevClose: prev!.close })
    }
  }

  // Hit 9: the first of yesterday's high and low to be traded through before 10:45 (an
  // open beyond it counts). The check sees bars in order, so the first break it sees is
  // the first of the day; if the other level has also gone by then, it doesn't fire.
  {
    const id = 'other_side_holds'
    if (levelProblem) out.push({ id, state: 'skipped', reason: levelProblem })
    else if (today.openT === null) out.push({ id, state: 'pending', reason: 'waiting for the 9:30 open' })
    else if (today.openT > hhmm(day, 9, 34)) out.push({ id, state: 'skipped', reason: 'the 9:30 bar is missing' })
    else {
      const ph = prev!.high!, pl = prev!.low!
      let tUp: number | null = null, tDn: number | null = null
      for (const [t, h, l] of today.rth) {
        if (tUp === null && h > ph) tUp = t
        if (tDn === null && l < pl) tDn = t
      }
      const range = rthAvg ? (ph - pl) / rthAvg : 0
      if (tUp !== null || tDn !== null) {
        const up = tUp !== null && (tDn === null || tUp < tDn)
        const both = tUp !== null && tDn !== null
        decided(id, !both, up ? ph : pl, up ? pl : ph, range, {
          side: both ? 'both' : up ? 'up' : 'down', breakAt: up ? tUp : tDn, prevDay: prev!.day,
          openedBeyond: (up ? tUp : tDn) === today.openT && (up ? today.open! > ph : today.open! < pl) ? 'yes' : 'no',
        })
      } else if (today.rthLast !== null && (today.rthLast >= hhmm(day, 10, 44) ||
        (etMinutes(now) >= 10 * 60 + 55 && today.rthLast >= hhmm(day, 10, 40)))) {
        decided(id, false, today.high ?? 0, ph, range, { side: 'none', prevDay: prev!.day, prevHigh: ph, prevLow: pl })
      } else {
        out.push({ id, state: 'pending', reason: `watching for a trade beyond yesterday's high (${ph}) or low (${pl}) until 10:45` })
      }
    }
  }

  // Hits 3 and 4, and Pick 2: from the first hour (9:30-10:29).
  {
    const ready = firstHourReady(today, day, now)
    const openOk = today.openT !== null && today.openT <= hhmm(day, 9, 34)
    const id3 = 'quiet_first_hour'
    if (!ready) out.push({ id: id3, state: 'pending', reason: 'waiting for the 10:29 bar' })
    else if (!openOk) out.push({ id: id3, state: 'skipped', reason: 'the first hour is incomplete' })
    else if (fhAvg === null) out.push({ id: id3, state: 'skipped', reason: 'fewer than 15 full days in the last 20' })
    else decided(id3, today.fhRange! <= QUIET_FIRST_HOUR_RATIO * fhAvg, today.fhRange!, fhAvg, today.fhRange! / fhAvg, { rthAvg })

    const id4 = 'trend_from_open'
    if (!ready) out.push({ id: id4, state: 'pending', reason: 'waiting for the 10:29 bar' })
    else if (!openOk) out.push({ id: id4, state: 'skipped', reason: 'the 9:30 bar is missing' })
    else if (rthAvg === null) out.push({ id: id4, state: 'skipped', reason: 'fewer than 15 full days in the last 20' })
    else {
      const move = today.p1030! - today.open!
      decided(id4, Math.abs(move) >= TREND_RATIO * rthAvg, move, rthAvg, Math.abs(move) / rthAvg,
        { side: move >= 0 ? 'up' : 'down', open: today.open, p1030: today.p1030 })
    }

    // Pick 2: opened beyond yesterday's high or low, but the 10:29 price is back across
    // yesterday's close (the gap given back). Cancels Hits 5 and Pick 1 for the day.
    const id5 = 'gap_given_back'
    if (levelProblem) out.push({ id: id5, state: 'skipped', reason: levelProblem })
    else if (!ready) out.push({ id: id5, state: 'pending', reason: 'waiting for the 10:29 bar' })
    else if (!openOk) out.push({ id: id5, state: 'skipped', reason: 'the 9:30 bar is missing' })
    else {
      const pc = prev!.close!, o = today.open!, p = today.p1030!
      const side = o > prev!.high! ? 'up' : o < prev!.low! ? 'down' : 'inside'
      const back = (side === 'up' && p < pc) || (side === 'down' && p > pc)
      decided(id5, back, p, pc, rthAvg ? Math.abs(p - pc) / rthAvg : 0, {
        side, gap: side === 'inside' ? 'none' : back ? 'given back' : 'held',
        open: o, p1030: p, prevDay: prev!.day, prevHigh: prev!.high, prevLow: prev!.low, prevClose: pc,
      })
    }
  }

  const order = new Map(SETUP_IDS.map((id, i) => [id, i]))
  return out.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
}

// The check runs every 15 minutes from 5:00 to 11:00 ET on weekdays.
export const SCAN_START = 5 * 60
export const SCAN_END = 11 * 60
export function inScanWindow(now: Date): boolean {
  const m = etMinutes(now)
  const w = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now)}T12:00:00Z`).getUTCDay()
  return w >= 1 && w <= 5 && m >= SCAN_START && m <= SCAN_END
}

// ---- Wording (email, invite, web banner) ----

export interface SetupRow extends SignalRow {
  signal: SetupId
  detail: SetupDetail & SignalRow['detail']
}

const pts = (x: number) => `${Math.round(x).toLocaleString('en-US')} pts`
const pct = (x: number) => `${Math.round(x)}%`
const price = (x: unknown) => (typeof x === 'number' ? x.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(x))
const clock = (t: unknown) => {
  if (typeof t !== 'number') return ''
  const m = etMinutes(new Date(t * 1000))
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} ET`
}
const record = (s: SetupStats, what: string, other = 'On other days it\'s') =>
  `${what} ${pct(s.allPct)} of the time (${s.allN} days since 2021), and ${pct(s.recentPct)} in the last 12 months (${s.recentN} days). ${other} about ${pct(s.basePct)}.`

export function setupLines(row: SetupRow): AlertLines {
  const meta = setupMeta(row.signal)!
  const s = meta.stats
  const d = row.detail
  switch (row.signal) {
    case 'quiet_overnight':
      return quietLines(row)
    case 'big_day_smaller':
      return {
        headline: 'Huge day yesterday on MNQ: today is likely smaller',
        facts: [
          `Yesterday's 9:30–16:00 range was ${pts(row.value)}, ${row.ratio.toFixed(2)}× its 20-day average of ${pts(row.baseline)}.`,
          record(s, 'After days like this, the next day\'s range was smaller'),
        ],
        advice: meta.advice,
      }
    case 'quiet_day_bigger':
      return {
        headline: 'Quiet day yesterday on MNQ: today\'s range is likely bigger',
        facts: [
          `Yesterday's 9:30–16:00 range was ${pts(row.value)}, ${row.ratio.toFixed(2)}× its 20-day average of ${pts(row.baseline)}.`,
          record(s, 'After days like this, the next day\'s range was bigger than yesterday\'s'),
        ],
        advice: meta.advice,
      }
    case 'overnight_took_high':
      return {
        headline: 'MNQ\'s overnight took out yesterday\'s high: regular hours likely trade above it too',
        facts: [
          `The overnight traded up to ${price(row.value)}, above yesterday's 9:30–16:00 high of ${price(row.baseline)}.`,
          record(s, 'On days like this, 9:30–16:00 also traded above yesterday\'s high'),
        ],
        advice: meta.advice,
      }
    case 'open_outside_range': {
      const above = d.side === 'above'
      return {
        headline: `MNQ opened ${above ? 'above yesterday\'s high' : 'below yesterday\'s low'}: the close likely stays ${above ? 'above' : 'below'} yesterday's close`,
        facts: [
          `9:30 open ${price(row.value)}; yesterday's ${above ? 'high' : 'low'} ${price(row.baseline)} and close ${price(d.prevClose)}.`,
          record(s, 'On days like this, the close stayed on the open\'s side of yesterday\'s close', 'On days opening inside yesterday\'s range it\'s'),
        ],
        advice: meta.advice,
      }
    }
    case 'open_above_pdh':
      return {
        headline: 'MNQ opened above yesterday\'s high: the close likely stays above it',
        facts: [
          `9:30 open ${price(row.value)}, above yesterday's 9:30–16:00 high of ${price(row.baseline)}.`,
          record(s, 'On days like this, the 16:00 close stayed above yesterday\'s high', 'On days that break the high later it\'s'),
          'This one is under the journal\'s 75% bar: it\'s a pick you asked to track.',
        ],
        advice: meta.advice,
      }
    case 'other_side_holds': {
      const up = d.side === 'up'
      return {
        headline: `MNQ took out yesterday's ${up ? 'high' : 'low'}: yesterday's ${up ? 'low' : 'high'} likely holds today`,
        facts: [
          `9:30–16:00 traded ${up ? 'above' : 'below'} yesterday's ${up ? 'high' : 'low'} of ${price(row.value)}${d.openedBeyond === 'yes' ? ' from the open' : ` at ${clock(d.breakAt)}`}. Yesterday's ${up ? 'low' : 'high'} is ${price(row.baseline)}, ${pts(Math.abs(row.value - row.baseline))} away.`,
          record(s, 'Once one side of yesterday\'s range went, the other side held all day', 'On any day, a given level holds'),
        ],
        advice: meta.advice,
      }
    }
    case 'quiet_first_hour':
      return {
        headline: 'Quiet first hour on MNQ: a below-average day is likely',
        facts: [
          `The 9:30–10:30 range was ${pts(row.value)}, ${row.ratio.toFixed(2)}× its 20-day average of ${pts(row.baseline)}.`,
          record(s, 'On days like this, the 9:30–16:00 range ended below its 20-day average'),
        ],
        advice: meta.advice,
      }
    case 'trend_from_open': {
      const up = row.value >= 0
      return {
        headline: `MNQ is ${pts(Math.abs(row.value))} ${up ? 'up' : 'down'} from the open at 10:30: the close likely stays ${up ? 'above' : 'below'} the open`,
        facts: [
          `At 10:30 price was ${price(d.p1030)}, ${pts(Math.abs(row.value))} ${up ? 'above' : 'below'} the 9:30 open of ${price(d.open)}: ${row.ratio.toFixed(2)}× the 20-day average day range of ${pts(row.baseline)}.`,
          record(s, 'On days like this, the 16:00 close stayed on that side of the open'),
        ],
        advice: meta.advice,
      }
    }
    case 'gap_given_back': {
      const up = d.side === 'up'
      return {
        headline: `MNQ gave back its gap ${up ? 'up' : 'down'}: the close is now more likely ${up ? 'below' : 'above'} yesterday's close`,
        facts: [
          `9:30 open ${price(d.open)}, ${up ? 'above yesterday\'s high of ' + price(d.prevHigh) : 'below yesterday\'s low of ' + price(d.prevLow)}. At 10:30 price was ${price(row.value)}, back ${up ? 'below' : 'above'} yesterday's close of ${price(row.baseline)}.`,
          record(s, `On days like this, the 16:00 close stayed ${up ? 'below' : 'above'} yesterday's close`, 'When the gap is still there at 10:30 it\'s'),
          'So Hit 5 ("close stays on the open\'s side") is off today: on these days it held only about 1 day in 3. This one is under the journal\'s 75% bar: it\'s a pick you asked to track.',
        ],
        advice: meta.advice,
      }
    }
  }
}

// What a decided-but-not-fired check found, in a few words (Stats and Settings).
export function notFiredText(row: SetupRow): string {
  const d = row.detail
  switch (row.signal) {
    case 'quiet_overnight': return `overnight ${pts(row.value)} = ${row.ratio.toFixed(2)}× its average (needs 0.6× or less)`
    case 'big_day_smaller': return `yesterday ${row.ratio.toFixed(2)}× its average (needs ${BIG_DAY_RATIO}× or more)`
    case 'quiet_day_bigger': return `yesterday ${row.ratio.toFixed(2)}× its average (needs ${QUIET_DAY_RATIO}× or less)`
    case 'overnight_took_high': return `the overnight stayed below yesterday's high of ${price(row.baseline)}`
    case 'open_outside_range': return `opened inside yesterday's range (${price(d.prevLow)}–${price(d.prevHigh)})`
    case 'open_above_pdh': return `opened at or below yesterday's high of ${price(row.baseline)}`
    case 'other_side_holds': return d.side === 'both'
      ? 'both of yesterday\'s levels went before the check saw the first one'
      : `no trade beyond yesterday's high (${price(d.prevHigh)}) or low (${price(d.prevLow)}) before 10:45`
    case 'quiet_first_hour': return `first hour ${pts(row.value)} = ${row.ratio.toFixed(2)}× its average (needs ${QUIET_FIRST_HOUR_RATIO}× or less)`
    case 'trend_from_open': return `${pts(Math.abs(row.value))} from the open = ${row.ratio.toFixed(2)}× an average day (needs ${TREND_RATIO}× or more)`
    case 'gap_given_back': return d.gap === 'held'
      ? `the gap ${d.side === 'down' ? 'down' : 'up'} held: 10:30 price ${price(row.value)} still ${d.side === 'down' ? 'below' : 'above'} yesterday's close of ${price(row.baseline)}`
      : `opened inside yesterday's range (${price(d.prevLow)}–${price(d.prevHigh)}), so there was no gap to give back`
  }
}

export function inviteSummary(row: SetupRow): string {
  const meta = setupMeta(row.signal)!
  return `MNQ: ${meta.title}`
}

// ---- One email per check ----

const mins = (t: [number, number]) => t[0] * 60 + t[1]

/**
 * What one person's email holds. `fresh`: the signals they haven't had today, one
 * section each. `today`: every signal that fired today, for the day's single calendar
 * event, which each later email updates (same uid, higher sequence).
 */
export function alertBundle(fresh: SetupRow[], today: SetupRow[]) {
  const byOrder = (a: SetupRow, b: SetupRow) => SETUP_IDS.indexOf(a.signal) - SETUP_IDS.indexOf(b.signal)
  const f = [...fresh].sort(byOrder)
  const all = [...new Map([...today, ...fresh].map(r => [r.signal, r])).values()].sort(byOrder)
  const metas = all.map(r => setupMeta(r.signal)!)
  return {
    sections: f.map(setupLines),
    names: f.map(r => setupMeta(r.signal)!.badge),
    invite: {
      lines: all.map(setupLines),
      summary: all.length === 1 ? inviteSummary(all[0]) : `MNQ signals: ${metas.map(m => m.badge).join(', ')}`,
      start: metas.map(m => m.event[0]).reduce((a, b) => (mins(b) < mins(a) ? b : a)),
      end: metas.map(m => m.event[1]).reduce((a, b) => (mins(b) > mins(a) ? b : a)),
    },
  }
}
