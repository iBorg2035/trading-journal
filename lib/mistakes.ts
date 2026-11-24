// Per-trade review: a fixed list of mistake tags (fixed, so the same mistake always
// adds up under one name), "did you follow your plan?", and a reviewed flag.
// The columns (trades.mistakes / followed_plan / reviewed) come from
// supabase/migrations/20261124000000_trade_review_and_weekly_reviews.sql. Until
// that runs they're simply absent, so every field here is optional.

import { summarize, type Bucket, type BreakdownRow } from './breakdown'

export const REVIEW_MIGRATION = 'supabase/migrations/20261124000000_trade_review_and_weekly_reviews.sql'

export const MISTAKES: { key: string; label: string }[] = [
  { key: 'revenge', label: 'Revenge trade' },
  { key: 'fomo', label: 'FOMO entry' },
  { key: 'chased', label: 'Chased price' },
  { key: 'late_entry', label: 'Late entry' },
  { key: 'no_stop', label: 'No stop' },
  { key: 'moved_stop', label: 'Moved stop' },
  { key: 'early_exit', label: 'Early exit' },
  { key: 'held_loser', label: 'Held a loser' },
  { key: 'oversized', label: 'Oversized' },
  { key: 'undersized', label: 'Undersized' },
  { key: 'overtrading', label: 'Overtrading' },
  { key: 'tilt', label: 'Tilt' },
]

// Why a tag was suggested (lib/behavior suggestMistakes) — tooltip / confirm text.
export const SUGGESTION_REASON: Record<string, string> = {
  revenge: 'Opened within 10 minutes of a losing trade closing',
  tilt: 'Taken after 2 or more losses in a row that day',
  overtrading: '6th trade of the day or later',
}

export const mistakeLabel = (key: string) => MISTAKES.find(m => m.key === key)?.label ?? key.replace(/_/g, ' ')

export interface ReviewFields {
  mistakes?: string[] | null
  followed_plan?: boolean | null
  reviewed?: boolean | null
}

export const hasMistakes = (t: ReviewFields) => (t.mistakes?.length ?? 0) > 0

// Reviewed = ticked "Reviewed", or any review field filled in (tagging a mistake or
// answering the plan question means you looked at the trade).
export const isReviewed = (t: ReviewFields) => t.reviewed === true || hasMistakes(t) || t.followed_plan != null

export interface MistakeStats {
  total: number
  reviewed: number
  byMistake: BreakdownRow[] // most expensive first; a trade with two mistakes counts in both
  withMistakes: Bucket
  clean: Bucket             // reviewed, no mistakes, plan not broken
  followed: Bucket          // "Followed plan?" = Yes
  broke: Bucket             // "Followed plan?" = No
}

export function computeMistakeStats(trades: (ReviewFields & { net_pnl: number | null })[]): MistakeStats {
  const closed = trades.filter(t => t.net_pnl != null)
  const per = new Map<string, number[]>()
  const withM: number[] = [], clean: number[] = [], followed: number[] = [], broke: number[] = []
  let reviewed = 0
  for (const t of closed) {
    const pnl = t.net_pnl as number
    if (isReviewed(t)) reviewed++
    if (t.followed_plan === true) followed.push(pnl)
    if (t.followed_plan === false) broke.push(pnl)
    if (hasMistakes(t)) {
      withM.push(pnl)
      for (const k of new Set(t.mistakes)) {
        const list = per.get(k)
        if (list) list.push(pnl)
        else per.set(k, [pnl])
      }
    } else if (isReviewed(t) && t.followed_plan !== false) {
      clean.push(pnl)
    }
  }
  const byMistake = [...per.entries()]
    .map(([key, pnls]) => ({ key, label: mistakeLabel(key), ...summarize(pnls) }))
    .sort((a, b) => a.netPnl - b.netPnl || a.label.localeCompare(b.label))
  return {
    total: closed.length,
    reviewed,
    byMistake,
    withMistakes: summarize(withM),
    clean: summarize(clean),
    followed: summarize(followed),
    broke: summarize(broke),
  }
}
