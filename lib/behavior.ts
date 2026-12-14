// Behaviour patterns worked out from the ORDER of trades — no tagging needed.
// Each trade is bucketed by what came right before it on the same account and the
// same trading day (18:00 ET rollover): the first trade of a day starts fresh, so
// yesterday's last loss never makes this morning's first trade look like revenge.
// Per account, because a copier mirrors one trade onto several accounts: in the
// "All accounts" view those copies would otherwise sit back to back and look like
// instant re-entries.

import { tradingDate } from './risk'
import { summarize, type Bucket, type BreakdownRow } from './breakdown'

// A new trade opened within this many minutes of a losing trade closing.
export const REENTRY_MINUTES = 10
// "Late" trades: this trade number of the day and later.
export const LATE_TRADE_NUMBER = 6

export interface SequenceTrade {
  date: string
  time: string | null
  exit_time: string | null
  net_pnl: number | null
  account_id?: string | null
  // Set by lib/copies collapseCopies: all rows share one sequence instead of one per account.
  sequence_key?: string
}

export interface BehaviorStats {
  baseline: Bucket       // every closed trade
  afterLoss: Bucket      // the previous trade that day lost
  reentry: Bucket        // ...and this one opened within REENTRY_MINUTES of it closing
  afterLossStreak: Bucket // 2+ losses in a row that day
  lateTrades: Bucket     // LATE_TRADE_NUMBER-th trade of the day or later
  afterOutcome: BreakdownRow[]  // first of day / after N wins / after BE / after N losses
  byTradeNumber: BreakdownRow[] // 1st, 2nd, 3rd, 4th–5th, 6th+ trade of the day
}

// Minutes since the epoch for a date + "HH:MM[:SS]" wall time (zone-free: only
// differences between two stamps are ever used).
function stamp(date: string, time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(time)
  const day = Date.parse(`${date}T00:00:00Z`)
  if (!m || !Number.isFinite(day)) return null
  return day / 60000 + Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / 60 : 0)
}

// When the trade ended: its exit time, or — if no exit time was recorded — its entry
// time. Entry is never later than the real exit, so a gap measured from it can only
// be too LONG: a re-entry is never flagged that wasn't one.
function endStamp(t: SequenceTrade): number | null {
  if (!t.time) return null
  const entry = stamp(t.date, t.time)
  if (entry == null) return null
  const exit = t.exit_time ? stamp(t.date, t.exit_time) : null
  if (exit == null) return entry
  return exit < entry ? exit + 1440 : exit // held past midnight
}

const AFTER_ROWS: { key: string; label: string }[] = [
  { key: 'first', label: 'First trade of the day' },
  { key: 'w1', label: 'After 1 win' },
  { key: 'w2', label: 'After 2 wins in a row' },
  { key: 'w3', label: 'After 3+ wins in a row' },
  { key: 'be', label: 'After a breakeven' },
  { key: 'l1', label: 'After 1 loss' },
  { key: 'l2', label: 'After 2 losses in a row' },
  { key: 'l3', label: 'After 3+ losses in a row' },
]

const NUMBER_ROWS: { key: string; label: string }[] = [
  { key: '1', label: '1st trade' },
  { key: '2', label: '2nd trade' },
  { key: '3', label: '3rd trade' },
  { key: '4-5', label: '4th–5th trade' },
  { key: '6+', label: '6th+ trade' },
]

const numberKey = (n: number) => (n <= 3 ? String(n) : n <= 5 ? '4-5' : '6+')

function rows(defs: { key: string; label: string }[], pnls: Map<string, number[]>): BreakdownRow[] {
  return defs
    .filter(d => (pnls.get(d.key)?.length ?? 0) > 0)
    .map(d => ({ key: d.key, label: d.label, ...summarize(pnls.get(d.key)!) }))
}

// What came right before each closed trade, on its account (or, in the copies-once
// view, across all accounts) and trading day.
export interface SequenceContext {
  n: number          // trade number within the day (1 = first)
  streak: number     // before this trade: +k = k wins in a row, -k = k losses, 0 = start / after BE
  reentry: boolean   // opened within REENTRY_MINUTES of a losing trade closing
  lossGap: number | null // minutes from the previous trade closing at a loss to this one opening (null: not after a loss, untimed, or overlapping)
  dayPnl: number     // that day's realized net P&L when this trade opened (earlier
                     // trades that had closed by then; all earlier ones if untimed)
}

// Walk each account's closed trades in time order, calling `visit` with the context.
// Stable sort, so trades with the same date and time keep the order they came in.
export function walkSequence<T extends SequenceTrade>(trades: T[], visit: (t: T, ctx: SequenceContext) => void): void {
  const byAccount = new Map<string, T[]>()
  for (const t of trades) {
    if (t.net_pnl == null) continue // open position: no result yet
    const k = t.sequence_key ?? t.account_id ?? ''
    const list = byAccount.get(k)
    if (list) list.push(t)
    else byAccount.set(k, [t])
  }

  for (const list of byAccount.values()) {
    const sorted = list
      .map((t, i) => ({ t, i, key: `${t.date} ${t.time ?? ''}` }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.i - b.i))
      .map(x => x.t)

    let day = ''
    let n = 0
    let streak = 0
    let prevEnd: number | null = null
    let closed: { end: number | null; pnl: number }[] = []
    for (const t of sorted) {
      const pnl = t.net_pnl as number
      const td = tradingDate(t.date, t.time)
      if (td !== day) { day = td; n = 0; streak = 0; prevEnd = null; closed = [] }
      n++
      const start = t.time ? stamp(t.date, t.time) : null
      const dayPnl = closed.reduce((sum, x) => (start == null || x.end == null || x.end <= start ? sum + x.pnl : sum), 0)
      let lossGap: number | null = null
      if (streak < 0 && start != null && prevEnd != null) {
        const gap = start - prevEnd
        // A negative gap means it opened while the losing trade was still running —
        // not a reaction to the loss, so it doesn't count.
        if (gap >= 0) lossGap = gap
      }
      const reentry = lossGap != null && lossGap <= REENTRY_MINUTES
      visit(t, { n, streak, reentry, lossGap, dayPnl })
      streak = pnl > 0 ? (streak > 0 ? streak + 1 : 1) : pnl < 0 ? (streak < 0 ? streak - 1 : -1) : 0
      prevEnd = endStamp(t)
      closed.push({ end: prevEnd, pnl })
    }
  }
}

export function computeBehavior(trades: SequenceTrade[]): BehaviorStats {
  const all: number[] = []
  const afterLoss: number[] = []
  const reentry: number[] = []
  const afterLossStreak: number[] = []
  const late: number[] = []
  const after = new Map<string, number[]>()
  const byNumber = new Map<string, number[]>()
  const push = (m: Map<string, number[]>, k: string, v: number) => {
    const list = m.get(k)
    if (list) list.push(v)
    else m.set(k, [v])
  }

  walkSequence(trades, (t, { n, streak, reentry: isReentry }) => {
    const pnl = t.net_pnl as number
    all.push(pnl)
    push(byNumber, numberKey(n), pnl)
    if (n >= LATE_TRADE_NUMBER) late.push(pnl)

    if (n === 1) push(after, 'first', pnl)
    else if (streak > 0) push(after, `w${Math.min(streak, 3)}`, pnl)
    else if (streak < 0) push(after, `l${Math.min(-streak, 3)}`, pnl)
    else push(after, 'be', pnl)

    if (streak < 0) {
      afterLoss.push(pnl)
      if (streak <= -2) afterLossStreak.push(pnl)
      if (isReentry) reentry.push(pnl)
    }
  })

  return {
    baseline: summarize(all),
    afterLoss: summarize(afterLoss),
    reentry: summarize(reentry),
    afterLossStreak: summarize(afterLossStreak),
    lateTrades: summarize(late),
    afterOutcome: rows(AFTER_ROWS, after),
    byTradeNumber: rows(NUMBER_ROWS, byNumber),
  }
}

// Mistake tags the trade ORDER suggests (keys from lib/mistakes MISTAKES), by trade id:
//   revenge     — opened within REENTRY_MINUTES of a losing trade closing
//   tilt        — taken after 2+ losses in a row that day
//   overtrading — the LATE_TRADE_NUMBER-th trade of the day or later
// Suggestions only: nothing is saved until you confirm (Trades → Auto-tag, or a chip
// in the trade's Review section).
export function suggestMistakes<T extends SequenceTrade & { id: string }>(trades: T[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  walkSequence(trades, (t, { n, streak, reentry }) => {
    const tags: string[] = []
    if (reentry) tags.push('revenge')
    if (streak <= -2) tags.push('tilt')
    if (n >= LATE_TRADE_NUMBER) tags.push('overtrading')
    if (tags.length) out.set(t.id, tags)
  })
  return out
}
