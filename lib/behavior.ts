// Behaviour patterns worked out from the ORDER of trades — no tagging needed.
// Each trade is bucketed by what came right before it on the same account and the
// same trading day (18:00 ET rollover): the first trade of a day starts fresh, so
// yesterday's last loss never makes this morning's first trade look like revenge.
// Per account, because a copier mirrors one trade onto several accounts: in the
// "All accounts" view those copies would otherwise sit back to back and look like
// instant re-entries.

import { walkSequence, type SequenceTrade } from './sequence'
import { summarize, type Bucket, type BreakdownRow } from './breakdown'

export { REENTRY_MINUTES, walkSequence, type SequenceContext, type SequenceTrade } from './sequence'

// "Late" trades: this trade number of the day and later.
export const LATE_TRADE_NUMBER = 6

export interface BehaviorStats {
  baseline: Bucket       // every closed trade
  afterLoss: Bucket      // the previous trade that day lost
  reentry: Bucket        // ...and this one opened within REENTRY_MINUTES of it closing
  afterLossStreak: Bucket // 2+ losses in a row that day
  lateTrades: Bucket     // LATE_TRADE_NUMBER-th trade of the day or later
  afterOutcome: BreakdownRow[]  // first of day / after N wins / after BE / after N losses
  byTradeNumber: BreakdownRow[] // 1st, 2nd, 3rd, 4th–5th, 6th+ trade of the day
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
