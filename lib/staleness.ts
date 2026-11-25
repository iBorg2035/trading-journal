// "Is the journal out of date?" Trades are logged after the session by an automated
// run; when that silently stops, the journal just stops growing. This flags:
//   • no trades at all for STALE_AFTER_DAYS full trading days, and
//   • an active account STALE_AFTER_DAYS+ trading days behind the newest one (a copier
//     mirrored trades to some accounts, but only some of them got logged).
// Pure: callers pass each active account's newest trading day and today's.

import { holidayOn } from './marketCalendar'
import { shiftDateISO } from './risk'

export const STALE_AFTER_DAYS = 2

// Mon–Fri, minus full CME closures (early-close days still count as trading days).
export function isTradingDay(date: string): boolean {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay()
  if (dow === 0 || dow === 6) return false
  const h = holidayOn(date)
  return !(h && h.close === null)
}

// Trading days strictly between `from` and `to` (both excluded).
export function tradingDaysBetween(from: string, to: string): number {
  let n = 0
  for (let d = shiftDateISO(from, 1); d < to; d = shiftDateISO(d, 1)) if (isTradingDay(d)) n++
  return n
}

export interface AccountActivity {
  id: string
  name: string
  lastDay: string | null // newest trading day with a trade; null = none yet
}

export interface Staleness {
  lastDay: string        // newest trading day with a trade on any of these accounts
  missed: number         // full trading days since, with no trade logged at all
  lagging: { id: string; name: string; lastDay: string; behind: number }[]
  signature: string      // changes whenever what the banner says changes (for dismissal)
}

// null = nothing to flag (or no trades yet to judge by).
export function staleness(accounts: AccountActivity[], today: string): Staleness | null {
  const active = accounts.filter((a): a is AccountActivity & { lastDay: string } => a.lastDay != null)
  if (active.length === 0) return null
  const lastDay = active.reduce((m, a) => (a.lastDay > m ? a.lastDay : m), active[0].lastDay)
  const missed = tradingDaysBetween(lastDay, today)
  // Trading days the newest account traded after this one: (its last day, lastDay].
  const behindBy = (d: string) => tradingDaysBetween(d, lastDay) + (isTradingDay(lastDay) ? 1 : 0)
  const lagging = active
    .filter(a => a.lastDay < lastDay && behindBy(a.lastDay) >= STALE_AFTER_DAYS)
    .map(a => ({ id: a.id, name: a.name, lastDay: a.lastDay, behind: behindBy(a.lastDay) }))
  const stale = missed >= STALE_AFTER_DAYS
  if (!stale && lagging.length === 0) return null
  // Lagging accounts are keyed by their OWN last day, not the newest one, so a
  // dismissed note about paused accounts stays dismissed as other accounts keep
  // trading — it returns only when one of them trades again or another falls behind.
  const signature = hash(`${stale ? lastDay : ''}|${lagging.map(a => `${a.id}:${a.lastDay}`).sort().join(',')}`)
  return { lastDay, missed: stale ? missed : 0, lagging, signature }
}

// Short, stable, cookie-safe hash (djb2).
function hash(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0
  return h.toString(36)
}
