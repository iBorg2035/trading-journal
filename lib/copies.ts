// Copy-traded fills: a trade copier mirrors one trade onto several accounts. In the
// combined view each copy is its own row, so win rate, streaks and behavior stats
// count one decision several times. collapseCopies keeps one row per copied trade.
//
// Copies are NOT identical rows: each account fills at its own price (a few ticks of
// slippage) and a second or two apart. Two trades are copies when they're on
// different accounts, same symbol and side, opened within COPY_WINDOW_SECONDS of
// each other at prices within COPY_PRICE_TOLERANCE.

export const COPY_WINDOW_SECONDS = 60
export const COPY_PRICE_TOLERANCE = 0.001 // 0.1% of price (~27 points on MNQ at 27,000)

export interface CopyCandidate {
  date: string
  time: string | null
  symbol: string
  side: string
  entry_price: number
  account_id?: string | null
  net_pnl?: number | null // null = still open
}

// Copies often fill in the SAME second, where neither is first. A fixed order decides
// (account, then price, then result), so the copy that's kept never depends on how a
// page sorted its rows. It used to: Dashboard and Analytics kept different accounts'
// results and their totals were hundreds of dollars apart.
function sameSecondOrder(a: CopyCandidate, b: CopyCandidate): number {
  const x = a.account_id ?? '', y = b.account_id ?? ''
  if (x !== y) return x < y ? -1 : 1
  return Number(a.entry_price) - Number(b.entry_price) || Number(a.net_pnl ?? 0) - Number(b.net_pnl ?? 0)
}

function seconds(date: string, time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(time)
  const day = Date.parse(`${date}T00:00:00Z`)
  if (!m || !Number.isFinite(day)) return null
  return day / 1000 + Number(m[1]) * 3600 + Number(m[2]) * 60 + (m[3] ? Number(m[3]) : 0)
}

// What collapseCopies adds to each row it returns:
//   copy_ids     — ids of the copies it dropped (other accounts' fills of the same
//                  trade, with every piece of a split fill), so an edit like Auto-tag
//                  can reach every copy;
//   sequence_key — one shared key, so trade-order stats (lib/behavior walkSequence)
//                  read the collapsed rows as ONE trader's day. Without it they'd be
//                  split by whichever account happened to fill first each time.
export const COPIES_SEQUENCE = 'copies-once'
export type Collapsed<T> = T & { copy_ids: string[]; sequence_key: string }

// One row per copied trade: the earliest-opened copy (usually the lead account's
// fill), in the input's order. Trades without an entry time or account are never
// merged — there's nothing to match them on. Nor is a copy that's still open with one
// that has closed: hiding either would lose the open position or the closed result.
export function collapseCopies<T extends CopyCandidate>(trades: T[]): Collapsed<T>[] {
  const indexed = trades.map((t, i) => ({ t, i, at: t.time && t.account_id ? seconds(t.date, t.time) : null }))
  const byTime = indexed.filter(x => x.at != null)
    .sort((a, b) => (a.at as number) - (b.at as number) || sameSecondOrder(a.t, b.t) || a.i - b.i)
  const drop = new Set<number>()
  const copiesOf = new Map<number, string[]>()
  // Groups still inside the time window, each with its kept trade and the accounts in it.
  let open: { keep: typeof indexed[number]; accounts: Set<string>; copies: string[] }[] = []
  for (const x of byTime) {
    const at = x.at as number
    open = open.filter(g => at - (g.keep.at as number) <= COPY_WINDOW_SECONDS)
    const k = x.t
    const group = open.find(g =>
      g.keep.t.symbol === k.symbol && g.keep.t.side === k.side && !g.accounts.has(k.account_id as string)
      && (g.keep.t.net_pnl == null) === (k.net_pnl == null)
      && Math.abs(g.keep.t.entry_price - k.entry_price) <= g.keep.t.entry_price * COPY_PRICE_TOLERANCE)
    if (group) {
      drop.add(x.i)
      group.accounts.add(k.account_id as string)
      const { id, fill_ids } = k as { id?: unknown; fill_ids?: string[] }
      if (typeof id === 'string') group.copies.push(id, ...(fill_ids ?? []))
      copiesOf.set(group.keep.i, group.copies)
    } else {
      open.push({ keep: x, accounts: new Set([k.account_id as string]), copies: [] })
    }
  }
  return trades.flatMap((t, i) => (drop.has(i) ? [] : [{ ...t, copy_ids: copiesOf.get(i) ?? [], sequence_key: COPIES_SEQUENCE }]))
}
