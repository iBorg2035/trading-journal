// Each closed trade with what came right before it that day, on its account. Used by the
// behavior stats (lib/behavior) and the rule checks (lib/planRules).

import { tradingDate } from './tradingDay.ts'

// A new trade opened within this many minutes of a losing trade closing.
export const REENTRY_MINUTES = 10

export interface SequenceTrade {
  date: string
  time: string | null
  exit_time: string | null
  net_pnl: number | null
  account_id?: string | null
  // Set by lib/copies collapseCopies: all rows share one sequence instead of one per account.
  sequence_key?: string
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
