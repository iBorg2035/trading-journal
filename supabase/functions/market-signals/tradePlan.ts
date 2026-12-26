// Today's two rule-based MNQ trades, with their levels, for trading live (Dashboard, components/
// TradePlanPanel.tsx; app/api/market/trade-plan serves it) and the 9:45 email (planEmail.ts). They were back tested in the
// "back testing MNQ" project (findings/stat-trades.md, scripts/stat_trades.py): rules chosen on
// NQ 2010-2021, then run once on MNQ 2021-2026. (Not the dip's $175/$275 bracket: that is the
// owner's own, and made about nothing on NQ 2010-2021, see scripts/dip_nq_check.py there.)
//   Big move (Hit 4): at 10:30 price is at least half a normal day from the 9:30 open. Enter that
//     way at 10:30, stop at the 9:30 open, no target, out at 16:00.
//   High dip (Hit 7): the overnight traded above yesterday's 9:30-16:00 high, but 9:30 opens at or
//     below it and the first minute stays there. Buy a dip of 0.1 of a normal day below the open,
//     9:31-11:30, cancelled once yesterday's high trades. Stop 43.75 and target 68.75 points from
//     the entry ($175 and $275 on two MNQ, the owner's own bracket; the first version used 0.25 and
//     1 normal day), out at noon.
// "Normal day" = the average 9:30-16:00 range of the prior 20 trading days (full sessions only).
// The feed is about 10 minutes behind, so levels come first (they need only the 9:30 open, which
// can be typed from a live chart); what the rule then did follows from the feed.
// Pure logic: no network or file access, so vitest tests it directly.

import { addDays, baselines, etToUtc, FULL_RTH_BARS, type Bar } from './signal.ts'
import { dayDetail, inRollWindow, type DayDetail } from './setups.ts'
import { holidayOn } from './holidays.ts'

export type { Bar }
export const TICK = 0.25
export const POINT_USD = 2 // one MNQ contract
export const COST_POINTS = 1.25 // per round trip, as in the back test
export const MOVE = 0.5, DIP = 0.1 // of a normal day
export const DIP_STOP = 43.75, DIP_TARGET = 68.75 // points from the entry
export const MIN_ON_BARS = 800 // of 930 overnight minutes

const OPEN = 9 * 60 + 30
const at = (h: number, m = 0) => h * 60 + m - OPEN // minutes after 9:30
const T1030 = at(10, 30), T1130 = at(11, 30), NOON = at(12), CLOSE = at(16)

export type RuleId = 'big_move' | 'high_dip'

// MNQ back tests, one contract, after costs ("back testing MNQ" project, scripts/plan_records.py):
// the last 12 months of the data first, since that's what the owner goes by, then the years before.
export const RECENT = 'Last 12 months to Dec 14, 2026', BEFORE = '2021 to Dec 2025'
export interface TestResult { avgUsd: number; winPct: number; trades: number; worstDropUsd: number }
export const RULES: Record<RuleId, { name: string; edge: string; recent: TestResult; before: TestResult }> = {
  big_move: {
    name: 'Big move by 10:30', edge: 'big_move_1030',
    recent: { avgUsd: 32.09, winPct: 43, trades: 53, worstDropUsd: 2462 },
    before: { avgUsd: 48.52, winPct: 60, trades: 182, worstDropUsd: 2516 },
  },
  high_dip: {
    name: 'Dip under yesterday’s high', edge: 'pdh_dip',
    recent: { avgUsd: 66.82, winPct: 70, trades: 33, worstDropUsd: 90 },
    before: { avgUsd: 9.49, winPct: 46, trades: 123, worstDropUsd: 810 },
  },
}

// Those results for `n` contracts, as the card and the email both word them.
export function recordLines(id: RuleId, n: number): [string, string] {
  const cash = (x: number) => `$${Math.abs(Math.round(x * n)).toLocaleString('en-US')}`
  const say = (r: TestResult) => `${r.avgUsd < 0 ? '−' : '+'}${cash(r.avgUsd)} a trade, won ${r.winPct}% of ${r.trades}, worst losing stretch ${cash(r.worstDropUsd)}.`
  return [`${RECENT}: ${say(RULES[id].recent)}`, `${BEFORE}: ${say(RULES[id].before)}`]
}

// ---- Levels ----

type Round = (x: number) => number
export const toTick: Round = x => Math.round(x / TICK) * TICK
const up: Round = x => Math.ceil(x / TICK - 1e-9) * TICK
const down: Round = x => Math.floor(x / TICK + 1e-9) * TICK

// Long at or above `long`, short at or below `short`, at 10:30; the stop is the open.
export const moveLevels = (open: number, normal: number) => ({ long: up(open + MOVE * normal), short: down(open - MOVE * normal), stop: open })

// The resting buy order, with its stop and target if it fills at that price.
export function dipLevels(open: number, normal: number, round: Round = toTick) {
  const entry = round(open - DIP * normal)
  return { entry, stop: entry - DIP_STOP, target: entry + DIP_TARGET }
}

// ---- What a trade did ----

export type Exit = 'stop' | 'target' | 'time'
export interface Fill {
  side: 1 | -1
  entry: number
  entryT: number // epoch s
  stop: number
  target: number | null
  exit: Exit | null // null while still on
  exitT: number | null
  price: number // the exit, or the newest price while still on
  points: number // after costs once closed; before costs while still on
}

const sec = (day: string, m: number) => etToUtc(day, 0, 0).getTime() / 1000 + (OPEN + m) * 60 // no clock change ever falls in a weekday

// Runs an open position through the bars. Stop first when a bar has both; a gap through the stop
// fills at that bar's open; the target needs one tick through and can't fill in a limit entry's bar.
function run(rth: Bar[], day: string, p: { side: 1 | -1; entry: number; entryT: number; stop: number; target: number | null; limit: boolean; end: number }): Fill {
  const { side: s, entry, entryT, stop, target } = p
  const endT = sec(day, p.end)
  const base = { side: s, entry, entryT, stop, target }
  const done = (exit: Exit, exitT: number, price: number): Fill => ({ ...base, exit, exitT, price, points: s * (price - entry) - COST_POINTS })
  let last: Bar | null = null
  for (const b of rth) {
    if (b[0] < entryT) continue
    if (b[0] >= endT) break
    last = b
    const worst = s > 0 ? b[3] : b[2], best = s > 0 ? b[2] : b[3]
    if (s * worst <= s * stop) return done('stop', b[0], s * b[1] < s * stop ? b[1] : stop)
    if (target !== null && (!p.limit || b[0] > entryT) && s * best >= s * target + TICK) return done('target', b[0], target)
  }
  const newest = rth[rth.length - 1][0]
  const price = last ? last[4] : entry
  if (newest >= endT - 60) return done('time', endT, price)
  return { ...base, exit: null, exitT: null, price, points: s * (price - entry) }
}

export type RuleState =
  | { state: 'off'; reason: string } // can't be traded today
  | { state: 'waiting' } // not known yet
  | { state: 'none'; reason: string } // the setup or the entry didn't happen
  | { state: 'armed' } // high dip only: the order would be working
  | { state: 'on' | 'done'; fill: Fill }

const n2 = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function runMove(rth: Bar[], day: string, normal: number, final: boolean): RuleState {
  const newest = rth.length ? rth[rth.length - 1][0] : 0
  if (!rth.length || newest < sec(day, T1030 - 1)) return final ? { state: 'off', reason: 'the feed is missing the first hour' } : { state: 'waiting' }
  if (rth[0][0] > sec(day, 4)) return { state: 'off', reason: 'the feed is missing the 9:30 open' }
  const open = rth[0][1]
  const p1030 = rth.filter(b => b[0] < sec(day, T1030)).at(-1)![4]
  const move = p1030 - open
  if (Math.abs(move) < MOVE * normal) {
    return { state: 'none', reason: `price was ${n2(Math.abs(move))} points ${move >= 0 ? 'above' : 'below'} the open at 10:30; it needed ${n2(MOVE * normal)}` }
  }
  const e = rth.find(b => b[0] >= sec(day, T1030))
  if (!e) return { state: 'waiting' }
  const side = move > 0 ? 1 : -1
  if (side * e[1] <= side * open) return { state: 'none', reason: 'price was already back at the open' }
  const fill = run(rth, day, { side, entry: e[1], entryT: e[0], stop: open, target: null, limit: false, end: CLOSE })
  return { state: fill.exit ? 'done' : 'on', fill }
}

export function runDip(rth: Bar[], day: string, normal: number, prevHigh: number, onHigh: number | null, onBars: number, final: boolean, round: Round = toTick): RuleState {
  if (!rth.length) return final ? { state: 'off', reason: 'the feed is missing the open' } : { state: 'waiting' }
  if (rth[0][0] > sec(day, 4)) return { state: 'off', reason: 'the feed is missing the 9:30 open' }
  if (onBars < MIN_ON_BARS) return { state: 'off', reason: 'the feed is missing part of the overnight' }
  if (onHigh === null || onHigh <= prevHigh) return { state: 'none', reason: 'the overnight stayed below yesterday’s high' }
  const open = rth[0][1]
  if (open > prevHigh) return { state: 'none', reason: 'it opened above yesterday’s high' }
  if (rth[0][2] > prevHigh) return { state: 'none', reason: 'the first minute traded above yesterday’s high' }
  const { entry } = dipLevels(open, normal, round)
  for (const b of rth) {
    if (b[0] < sec(day, 1)) continue
    if (b[0] >= sec(day, T1130)) return { state: 'none', reason: 'the dip never came by 11:30' }
    if (b[2] >= prevHigh + TICK) return { state: 'none', reason: 'yesterday’s high traded before the dip, so the order was cancelled' }
    if (b[3] <= entry - TICK) {
      const price = Math.min(entry, b[1])
      const fill = run(rth, day, { side: 1, entry: price, entryT: b[0], stop: price - DIP_STOP, target: price + DIP_TARGET, limit: true, end: NOON })
      return { state: fill.exit ? 'done' : 'on', fill }
    }
  }
  return rth[rth.length - 1][0] >= sec(day, T1130 - 1) || final ? { state: 'none', reason: 'the dip never came by 11:30' } : { state: 'armed' }
}

// ---- The day ----

export interface PlanBase {
  day: string
  normal: number | null // a normal day's range, in points
  prevDay: string | null
  prevHigh: number | null
  off: string | null // why neither trade is on today
  dipOff: string | null // why the high dip is off today
}

export type PlanDay = DayDetail

export const isTradingDay = (day: string) => {
  const w = new Date(`${day}T12:00:00Z`).getUTCDay()
  const h = holidayOn(day)
  return w >= 1 && w <= 5 && !(h && h.close === null)
}
export function nextTradingDay(day: string): string {
  let d = addDays(day, 1)
  while (!isTradingDay(d)) d = addDays(d, 1)
  return d
}
export function prevTradingDay(day: string): string {
  let d = addDays(day, -1)
  while (!isTradingDay(d)) d = addDays(d, -1)
  return d
}

// `history`: the trading days before `day`, any order.
export function planBase(day: string, history: PlanDay[]): PlanBase {
  const hist = history.filter(d => d.day < day && d.rthBars > 0).sort((a, b) => a.day.localeCompare(b.day))
  const prev = hist.at(-1) ?? null
  const normal = baselines(hist).rthAvg
  const early = holidayOn(day)
  const off = early ? `the market closes early (${early.name})`
    : !prev || prev.day !== prevTradingDay(day) ? `the feed is missing ${prevTradingDay(day)}`
      : prev.rthBars < FULL_RTH_BARS ? 'the last session was a short one, and days after those were left out of the back test'
        : normal === null ? 'fewer than 15 full days are stored to work out a normal day' : null
  return {
    day, normal, prevDay: prev?.day ?? null, prevHigh: prev?.high ?? null, off,
    dipOff: off ? null : inRollWindow(day) ? 'it’s contract roll week, so the feed’s “yesterday’s high” may be from the old contract' : null,
  }
}

export interface PlanRules { big_move: RuleState; high_dip: RuleState }

export function runRules(base: PlanBase, bars: Bar[], final: boolean, round: Round = toTick): PlanRules {
  if (base.off || base.normal === null || base.prevHigh === null) {
    const off: RuleState = { state: 'off', reason: base.off ?? 'no data' }
    return { big_move: off, high_dip: off }
  }
  const a = sec(base.day, 0), z = sec(base.day, CLOSE)
  const rth = bars.filter(b => b[0] >= a && b[0] < z).sort((x, y) => x[0] - y[0])
  const d = dayDetail(base.day, bars)
  return {
    big_move: runMove(rth, base.day, base.normal, final),
    high_dip: base.dipOff ? { state: 'off', reason: base.dipOff }
      : runDip(rth, base.day, base.normal, base.prevHigh, d.onHigh, d.onBars, final, round),
  }
}

export interface PastTrade { day: string; rule: RuleId; fill: Fill }

// What the rules did on each stored day that has 20 days before it.
export function pastTrades(days: { day: string; bars: Bar[] }[], keep: number): { from: string | null; trades: PastTrade[] } {
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day))
  const detail = sorted.map(d => dayDetail(d.day, d.bars))
  const trades: PastTrade[] = []
  const start = Math.max(20, sorted.length - keep)
  for (let i = start; i < sorted.length; i++) {
    if (detail[i].rthBars < FULL_RTH_BARS) continue
    const r = runRules(planBase(sorted[i].day, detail.slice(0, i)), sorted[i].bars, true)
    for (const rule of ['big_move', 'high_dip'] as const) { const s = r[rule]; if (s.state === 'done') trades.push({ day: sorted[i].day, rule, fill: s.fill }) }
  }
  return { from: sorted[start]?.day ?? null, trades: trades.reverse() }
}

export interface PlanView {
  base: PlanBase
  today: boolean // the plan is for today (not the next trading day)
  lastBar: number | null
  price: number | null
  open: number | null // the 9:30 open, once the feed has it
  onHigh: number | null
  highTaken: boolean // the overnight has traded above yesterday's high, as far as the feed goes
  rules: PlanRules
  past: { from: string | null; trades: PastTrade[] }
}

export function planView(day: string, today: boolean, bars: Bar[], final: boolean, history: PlanDay[], past: PlanView['past']): PlanView {
  const base = planBase(day, history)
  const sorted = [...bars].sort((a, b) => a[0] - b[0])
  const last = sorted.at(-1) ?? null
  const d = dayDetail(day, sorted)
  return {
    base, today, lastBar: last?.[0] ?? null, price: last?.[4] ?? null,
    open: d.openT !== null && d.openT <= sec(day, 4) ? d.open : null,
    onHigh: d.onHigh, highTaken: base.prevHigh !== null && d.onHigh !== null && d.onHigh > base.prevHigh,
    rules: runRules(base, sorted, final), past,
  }
}

// Dollars for this many contracts.
export const usd = (points: number, contracts = 1) => Math.round(points * POINT_USD * contracts)
