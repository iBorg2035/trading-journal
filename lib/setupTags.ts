// One tap to say which setup a trade was (components/SetupTagger). The setups are the ones on
// the owner's pre-trade checklist; the tag goes in the trade's setup tags, which Analytics,
// Trades and the ICT page already read.

import { shiftDateISO, tradingDate } from './risk'

export const SETUPS = ['FVG', 'Sweep + FVG', 'ORB break', 'PDH/PDL break', 'No setup', 'Not sure'] as const
export type Setup = typeof SETUPS[number]

export const DAYS_BACK = 14 // older trades are hard to remember, so they aren't asked about

export interface TaggableTrade {
  id: string
  date: string
  time: string | null
  net_pnl: number | null
  setup_tags?: string | null
  account_id: string | null
  fill_ids?: string[] // a split fill's other rows (lib/splitFills)
  copy_ids?: string[] // the same trade on other accounts (lib/copies)
}

// Closed trades from the last two weeks, on accounts still in use, without a setup. Newest first.
export function needsSetup<T extends TaggableTrade>(trades: T[], activeAccounts: string[], today: string): T[] {
  const active = new Set(activeAccounts)
  const from = shiftDateISO(today, -DAYS_BACK)
  return trades
    .filter(t => t.net_pnl != null && !t.setup_tags?.trim() && t.account_id != null && active.has(t.account_id)
      && tradingDate(t.date, t.time) >= from)
    .sort((a, b) => `${b.date} ${b.time ?? ''}`.localeCompare(`${a.date} ${a.time ?? ''}`))
}

// Every saved row behind one trade in the list.
export const rowsOf = (t: TaggableTrade) => [...new Set([t.id, ...(t.fill_ids ?? []), ...(t.copy_ids ?? [])])]
