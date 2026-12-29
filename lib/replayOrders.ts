// TradingView Replay Trading "orders" export ("replay-trading-orders-all-….csv"): one row
// per ORDER (filled, cancelled…), not per trade. This pairs the fills back into round-trip
// trades for the Backtest importer. Times are the chart's timezone — taken as US-Eastern,
// like the "List of trades" export. A fill is stamped with the bar it happened in, so
// several orders can share one time.

import { FUTURES_POINT_VALUES } from './risk'
import { futuresRoot } from './importFormat'
import { sessionFor } from './sessions'

// One backtest trade as read from a TradingView file, whichever export it came from.
export interface ParsedRow {
  tradeNumber: string
  date: string
  time: string | null
  side: string
  entry_price: number
  exit_price: number
  entry_qty: number
  exit_qty: number
  exit_time: string | null
  session: string | null
  stop_loss: number | null
  take_profit: number | null
  mae_price: number | null
  mfe_price: number | null
  notes: string | null
  statedNetPnl: number | null
  // Commission TradingView itself charged (entry + exit); 0 in Bar Replay exports.
  fileCommission: number
  // When the entry order was PLACED (orders export only). "List of trades" stamps limit
  // entries with this time rather than the fill's, so the duplicate check compares both.
  placed_time?: string | null
}

export interface ParseResult {
  rows: ParsedRow[]
  warnings: string[]
  errors: string[]
}

const clean = (h: string) => h.trim().toLowerCase().replace(/\s+/g, ' ')

export function isReplayOrdersExport(headers: string[]): boolean {
  const h = headers.map(clean)
  return ['symbol', 'side', 'type', 'quantity', 'fill price', 'placing time', 'closing time', 'status'].every(k => h.includes(k))
}

// "CME_MINI:MNQ1!" → "MNQ", "CME_MINI:MNQZ2026" → "MNQ". Unknown symbols only lose the exchange.
export function replaySymbol(raw: string): string {
  const s = raw.trim().toUpperCase().replace(/^.*:/, '')
  const continuous = s.replace(/\d+!$/, '')
  if (FUTURES_POINT_VALUES[continuous]) return continuous
  return futuresRoot(s.replace(/([FGHJKMNQUVXZ])20(\d{2})$/, '$1$2'))
}

// The distinct symbols in an orders export (the importer handles one at a time).
export function replayOrderSymbols(headers: string[], rows: string[][]): string[] {
  const i = headers.map(clean).indexOf('symbol')
  return [...new Set(rows.map(r => r[i] ?? '').filter(Boolean).map(replaySymbol))]
}

function num(v: string): number | null {
  const s = v.replace(/[$,\s]/g, '')
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null
  return parseFloat(s)
}

// "YYYY-MM-DD HH:MM[:SS]" → a string that sorts in time order, or null.
function stamp(raw: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim())
  return m ? `${m[1]} ${m[2].padStart(2, '0')}:${m[3]}:${m[4] ?? '00'}` : null
}

interface Order {
  line: number
  buy: boolean
  type: string
  qty: number
  limit: number | null
  stop: number | null
  fill: number | null
  takeProfit: number | null
  stopLoss: number | null
  placed: string | null
  closed: string | null
  commission: number
}

interface Position {
  long: boolean
  open: number // contracts still open
  entries: { o: Order; qty: number }[]
  exits: { o: Order; qty: number }[]
  commission: number
}

const EPS = 1e-9
const round6 = (n: number) => Math.round(n * 1e6) / 1e6
const average = (fills: { o: Order; qty: number }[]) =>
  round6(fills.reduce((s, f) => s + f.o.fill! * f.qty, 0) / fills.reduce((s, f) => s + f.qty, 0))
const describe = (o: Order) => `${o.buy ? 'Buy' : 'Sell'} ${o.type} order`

export function parseReplayOrders(headers: string[], csvRows: string[][]): ParseResult {
  const warnings: string[] = []
  const errors: string[] = []
  const h = headers.map(clean)
  const get = (row: string[], name: string) => row[h.indexOf(name)] ?? ''

  const orders: Order[] = []
  const fills: Order[] = []
  for (let i = 0; i < csvRows.length; i++) {
    const row = csvRows[i]
    const line = i + 2
    const side = get(row, 'side').toLowerCase()
    const placed = stamp(get(row, 'placing time'))
    const order: Order = {
      line,
      buy: side === 'buy',
      type: get(row, 'type').toLowerCase(),
      qty: num(get(row, 'quantity')) ?? 0,
      limit: num(get(row, 'limit price')),
      stop: num(get(row, 'stop price')),
      fill: num(get(row, 'fill price')),
      takeProfit: num(get(row, 'take profit')),
      stopLoss: num(get(row, 'stop loss')),
      placed,
      closed: stamp(get(row, 'closing time')),
      commission: Math.abs(num(get(row, 'commission')) ?? 0),
    }
    const filled = get(row, 'status').toLowerCase() === 'filled'
    // Every later trade depends on the running position, so one unreadable fill would
    // silently mis-pair everything after it. Refuse the file instead.
    if (filled && ((side !== 'buy' && side !== 'sell') || order.qty <= 0 || order.fill == null || order.fill <= 0 || !order.closed)) {
      return { rows: [], warnings: [], errors: [`Row ${line}: this filled order has a missing or unreadable side, quantity, fill price or closing time, so the trades can't be paired reliably. Nothing was read from the file.`] }
    }
    if (!filled && order.fill != null) {
      warnings.push(`Row ${line}: has a fill price but its status is "${get(row, 'status')}" — not counted as a fill`)
    }
    orders.push(order)
    if (filled) fills.push(order)
  }
  if (fills.length === 0) {
    return { rows: [], warnings, errors: ['No filled orders in this file, so there are no trades to import.'] }
  }

  // Time order. Within one bar: the order placed first, then market orders (they fill at
  // once; a bracket leg placed with them can only fill afterwards), then bottom-up, since
  // the file lists the newest first.
  const placedAt = (o: Order) => o.placed ?? o.closed!
  const rank = (o: Order) => (o.type === 'market' ? 0 : 1)
  const compare = (a: Order, b: Order) =>
    a.closed!.localeCompare(b.closed!) || placedAt(a).localeCompare(placedAt(b)) || rank(a) - rank(b)
  fills.sort((a, b) => compare(a, b) || b.line - a.line)

  const positions: Position[] = []
  let pos: Position | null = null
  fills.forEach((o, i) => {
    const next = fills[i + 1]
    if (!pos && next && next.buy !== o.buy && compare(o, next) === 0) {
      warnings.push(`Rows ${next.line} and ${o.line}: a buy and a sell filled in the same bar and the file doesn't say which came first — check that trade's side`)
    }
    let left = o.qty
    if (pos && pos.long !== o.buy) {
      const qty = Math.min(left, pos.open)
      pos.exits.push({ o, qty })
      pos.commission += o.commission * (qty / o.qty)
      pos.open -= qty
      left -= qty
      if (pos.open <= EPS) { positions.push(pos); pos = null }
    }
    if (left > EPS) { // opens, adds to, or (the rest of a reversing order) flips the position
      pos ??= { long: o.buy, open: 0, entries: [], exits: [], commission: 0 }
      pos.entries.push({ o, qty: left })
      pos.commission += o.commission * (left / o.qty)
      pos.open += left
    }
  })
  const unclosed = pos as Position | null
  if (unclosed) {
    const first = unclosed.entries[0].o
    errors.push(`The ${unclosed.long ? 'long' : 'short'} opened ${first.closed!.slice(0, 16)} @ ${first.fill} was never fully closed in this file — skipped`)
  }

  const claimed = new Set<Order>() // bracket legs already matched to an earlier trade
  const rows = positions.map((p, i): ParsedRow => {
    const first = p.entries[0].o
    const last = p.exits[p.exits.length - 1].o
    const entry = average(p.entries)
    const qty = round6(p.entries.reduce((s, f) => s + f.qty, 0))
    if (p.entries.length > 1 || p.exits.length > 1) {
      warnings.push(`Trade ${i + 1}: ${p.entries.length} entry and ${p.exits.length} exit fills combined into one trade at average prices`)
    }

    // Planned stop/target: the bracket legs TradingView labels, plus the orders that
    // closed the trade. Unlabelled cancelled orders could be unrelated entries. Kept only
    // when there's a single price on the right side of the entry (not a trailed stop).
    const exitOrders = new Set(p.exits.map(f => f.o))
    const legs = orders.filter(o => {
      if (exitOrders.has(o)) return true
      if (claimed.has(o) || o.buy === p.long || !o.placed) return false
      if (o.type !== 'stop loss' && o.type !== 'take profit') return false
      return o.placed >= placedAt(first) && (o.placed < last.closed! || o.placed === first.closed)
    })
    legs.forEach(o => claimed.add(o))
    const single = (prices: (number | null)[], above: boolean) => {
      const distinct = [...new Set(prices.filter((x): x is number => x != null))]
      return distinct.length === 1 && (above ? distinct[0] > entry : distinct[0] < entry) ? distinct[0] : null
    }
    const isStop = (o: Order) => o.type.includes('stop')
    const stop_loss = single([first.stopLoss, ...legs.filter(isStop).map(o => o.stop)], !p.long)
    const take_profit = single([first.takeProfit, ...legs.filter(o => !isStop(o)).map(o => o.limit)], p.long)

    const [date, time] = first.closed!.split(' ')
    return {
      tradeNumber: String(i + 1),
      date,
      time,
      side: p.long ? 'long' : 'short',
      entry_price: entry,
      exit_price: average(p.exits),
      entry_qty: qty,
      exit_qty: qty,
      exit_time: last.closed!.split(' ')[1],
      session: sessionFor(time, date) || null,
      stop_loss,
      take_profit,
      mae_price: null, // not in this export
      mfe_price: null,
      notes: `Entry: ${describe(first)}. Exit: ${describe(last)}`,
      statedNetPnl: null,
      fileCommission: p.commission,
      placed_time: first.placed?.split(' ')[1] ?? null,
    }
  })
  return { rows, warnings, errors }
}

// Whether a file's trade is already in the backtest log. Beyond the exact match (same
// entry minute), the two TradingView exports can stamp one trade's entry differently, so
// an identical trade placed, or closed, in the same minute is the same trade.
type DupTrade = Pick<ParsedRow, 'date' | 'time' | 'side' | 'entry_price' | 'exit_price' | 'exit_qty' | 'exit_time' | 'placed_time'>
export function backtestDupKeys(t: DupTrade): string[] {
  const base = `${t.date}|${t.side}|${Number(t.entry_price)}|${Number(t.exit_price)}|${Number(t.exit_qty)}`
  const keys = [`${base}|in ${(t.time ?? '').slice(0, 5)}`]
  if (t.placed_time) keys.push(`${base}|in ${t.placed_time.slice(0, 5)}`)
  if (t.exit_time) keys.push(`${base}|out ${t.exit_time.slice(0, 5)}`)
  return keys
}
