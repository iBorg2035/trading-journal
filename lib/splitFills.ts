// Split fills: one position the trade log holds as several trades. Imports write one
// row per fill pairing, so a 2-contract order that filled at two prices — or closed
// at two — arrives as two trades, and every count, win rate, streak, rule check and
// per-trade average reads one decision twice. combineSplitFills joins the pieces back
// into one trade for stats. Stored trades never change: the Trades list and the
// Journal still show each saved row, so each one stays editable.
//
// Rows are pieces of one position only when ALL of these match:
//   • account, symbol and side;
//   • entry time to the second — real seconds: a time saved without them (stored as
//     :00) can't tell two trades in the same minute apart, so it's never joined;
//   • the insert they arrived in (created_at — every row of one import shares it).
// The pieces of a split position always arrive together in one import. A trade saved
// twice (an import, then the trade form) comes from two inserts, and two separate
// trades seconds apart have different entry times — neither is joined.

import { collapseCopies, type CopyCandidate } from './copies.ts'

export interface SplitCandidate {
  id?: string
  account_id?: string | null
  date: string
  time: string | null
  symbol: string
  side: string
  created_at?: string | null
}

// A position: the first piece's row with the pieces' contracts, fees and P&L added
// up and prices averaged by contracts. fill_ids = the other pieces' ids (none for a
// trade saved as one row).
export type Position<T> = T & { fill_ids: string[] }

function positionKey(t: SplitCandidate): string | null {
  const seconds = /^\d{1,2}:\d{2}:(\d{2})/.exec(t.time ?? '')?.[1]
  if (!t.account_id || !t.created_at || !t.symbol || !t.side || !seconds || seconds === '00') return null
  return [t.account_id, t.date, t.time, t.symbol, t.side, t.created_at].join('|')
}

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const cents = (n: number) => Math.round(n * 100) / 100
const SUMMED = ['entry_qty', 'exit_qty', 'fees', 'gross_pnl', 'net_pnl']

function combine<T extends SplitCandidate>(pieces: T[]): Position<T> {
  const rows = pieces as unknown as Record<string, unknown>[]
  const out: Record<string, unknown> = { ...rows[0] }
  // Any other field: the first piece's value, else the next piece that has one.
  for (const r of rows.slice(1)) {
    for (const [k, v] of Object.entries(r)) if (out[k] == null && v != null) out[k] = v
  }
  // Contracts, fees and P&L add up (null only when no piece has a value).
  for (const k of SUMMED) {
    if (!(k in out)) continue
    const vals = rows.map(r => num(r[k])).filter((v): v is number => v != null)
    out[k] = vals.length ? cents(vals.reduce((s, v) => s + v, 0)) : null
  }
  // Prices: averaged by contracts, every decimal kept (27191.75 + 27192 → 27191.875),
  // so the position's P&L still matches its pieces'.
  const average = (priceKey: string, qtyKeys: string[]) => {
    if (!(priceKey in out)) return
    let weight = 0, sum = 0
    for (const r of rows) {
      const p = num(r[priceKey])
      if (p == null) continue
      const q = qtyKeys.map(k => num(r[k])).find(v => v != null && v > 0) ?? 1
      weight += q
      sum += p * q
    }
    out[priceKey] = weight ? Math.round((sum / weight) * 1e6) / 1e6 : null
  }
  average('entry_price', ['entry_qty'])
  average('exit_price', ['exit_qty', 'entry_qty'])
  // Exit time: the last piece to close. Pieces share the entry time, and an exit
  // earlier than it is after midnight — later than any same-day exit.
  if ('exit_time' in out) {
    const entry = String(out.time ?? '')
    const rank = (x: string) => (x < entry ? '1' : '0') + x
    const exits = rows.map(r => r.exit_time).filter((v): v is string => typeof v === 'string' && v !== '')
    out.exit_time = exits.length ? exits.reduce((a, b) => (rank(b) > rank(a) ? b : a)) : null
  }
  // Worst and best prices reached: the most extreme piece's, by direction.
  const long = out.side === 'long'
  const extreme = (k: string, lowest: boolean) => {
    if (!(k in out)) return
    const vals = rows.map(r => num(r[k])).filter((v): v is number => v != null)
    out[k] = vals.length ? (lowest ? Math.min(...vals) : Math.max(...vals)) : null
  }
  extreme('mae_price', long)
  extreme('mfe_price', !long)
  // Lists of names (edges, mistakes): every piece's, once each.
  for (const [k, v] of Object.entries(out)) {
    if (!Array.isArray(v)) continue
    const lists = rows.map(r => r[k]).filter((x): x is unknown[] => Array.isArray(x))
    if (lists.every(l => l.every(x => typeof x === 'string'))) out[k] = [...new Set(lists.flat())]
  }
  out.fill_ids = rows.slice(1).map(r => r.id).filter((id): id is string => typeof id === 'string')
  return out as unknown as Position<T>
}

// Every row's position, plus the positions in the rows' order (each at its first
// piece). For lists that show each saved row but count positions (Trades).
export function indexSplitFills<T extends SplitCandidate>(trades: T[]): { positions: Position<T>[]; positionOf: Map<T, Position<T>> } {
  const groups = new Map<string, T[]>()
  for (const t of trades) {
    const k = positionKey(t)
    if (!k) continue
    const g = groups.get(k)
    if (g) g.push(t)
    else groups.set(k, [t])
  }
  const positions: Position<T>[] = []
  const positionOf = new Map<T, Position<T>>()
  for (const t of trades) {
    if (positionOf.has(t)) continue
    const k = positionKey(t)
    const pieces = k ? groups.get(k)! : [t]
    const p = pieces.length > 1 ? combine(pieces) : ({ ...t, fill_ids: [] } as Position<T>)
    positions.push(p)
    for (const piece of pieces) positionOf.set(piece, p)
  }
  return { positions, positionOf }
}

export function combineSplitFills<T extends SplitCandidate>(trades: T[]): Position<T>[] {
  return indexSplitFills(trades).positions
}

// What the stats pages count: split fills joined into positions, then — in the
// copies-once view — copies on other accounts dropped (lib/copies).
export function statsTrades<T extends SplitCandidate & CopyCandidate>(rows: T[], selection: string): Position<T>[] {
  const positions = combineSplitFills(rows)
  return selection === 'lead' ? collapseCopies(positions) : positions
}

// The saved rows behind statsTrades' positions, for the Trades list: it shows every
// row but must count exactly what the stats pages count. In the copies-once view each
// row carries its position's copy_ids and sequence_key (lib/copies).
export function statsRows<T extends SplitCandidate & CopyCandidate>(rows: T[], selection: string): T[] {
  if (selection !== 'lead') return rows
  const { positions, positionOf } = indexSplitFills(rows)
  const indexOf = new Map(positions.map((p, n) => [p, n]))
  const kept = new Map(collapseCopies(positions.map((p, n) => ({ ...p, n }))).map(p => [p.n, p]))
  return rows.flatMap(r => {
    const k = kept.get(indexOf.get(positionOf.get(r)!)!)
    return k ? [{ ...r, copy_ids: k.copy_ids, sequence_key: k.sequence_key }] : []
  })
}

// How many trades some saved rows stand for, and how many of them made money: the rows of
// a split position are one trade, judged on the rows given (a filter can leave one out).
export function countTrades<T extends { net_pnl?: number | null }>(rows: T[], positionOf: Map<T, unknown>): { trades: number; wins: number } {
  const nets = new Map<unknown, number>()
  for (const r of rows) {
    const position = positionOf.get(r) ?? r
    nets.set(position, cents((nets.get(position) ?? 0) + Number(r.net_pnl ?? 0)))
  }
  return { trades: nets.size, wins: [...nets.values()].filter(n => n > 0).length }
}

// A per-position result keyed by trade id, copied to each other piece's id too — so a
// list of saved rows can look up any of them.
export function spreadToFills<V>(byId: Map<string, V>, positions: { id?: string; fill_ids: string[] }[]): Map<string, V> {
  const out = new Map(byId)
  for (const p of positions) {
    const v = p.id != null ? byId.get(p.id) : undefined
    if (v !== undefined) for (const id of p.fill_ids) out.set(id, v)
  }
  return out
}
