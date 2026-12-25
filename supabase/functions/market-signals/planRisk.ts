// The trade plan's levels against the reader's own limits: the daily loss limit on their active
// accounts and the "max loss per trade" rule in their trading plan. Used by the Dashboard card and
// the 9:45 email, so both say the same thing. Risk is for the size the reader really trades.

import { MOVE, moveLevels, POINT_USD, TICK } from './tradePlan.ts'

// How far the 10:30 price usually is from the open when the big move is on, in normal days: the
// median of the back-tested trades (0.66 on both NQ 2010-2021 and MNQ 2021-2026). MOVE is the least.
export const MOVE_TYPICAL = 0.66

// 'unread': the limits couldn't be loaded, which the card and the email then say.
// `contracts`: how many MNQ they usually trade.
export type Limits = { daily: number | null; perTrade: number | null; contracts: number } | 'unread'

interface AccountRow { status: string; daily_loss_limit: unknown; pending_changes?: unknown; pending_effective_date?: string | null }
interface TradeRow { symbol?: unknown; entry_qty?: unknown }
interface PlanRow { max_loss_per_trade?: unknown; rules_from?: string | null }

const money = (v: unknown) => { const x = v == null ? 0 : Number(v); return x > 0 ? x : null }

// The most common size among recent MNQ trades (the larger one on a tie); 1 with no trades yet.
export function usualSize(trades: TradeRow[]): number {
  const n = new Map<number, number>()
  for (const t of trades) {
    const q = Number(t.entry_qty)
    if (String(t.symbol).toUpperCase().startsWith('MNQ') && q > 0) n.set(q, (n.get(q) ?? 0) + 1)
  }
  return [...n].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 1
}

export function limitsFrom(accounts: AccountRow[], plan: PlanRow | null, trades: TradeRow[], day: string): Limits {
  const daily = accounts.filter(a => a.status === 'active').map(a => {
    // A change scheduled in Settings counts from its day, even before the journal has applied it.
    const due = a.pending_effective_date && a.pending_effective_date <= day ? a.pending_changes as Record<string, unknown> | null : null
    return money(due && 'daily_loss_limit' in due ? due.daily_loss_limit : a.daily_loss_limit)
  }).filter((x): x is number => x !== null)
  return {
    daily: daily.length ? Math.min(...daily) : null,
    perTrade: plan && !(plan.rules_from && plan.rules_from > day) ? money(plan.max_loss_per_trade) : null,
    contracts: usualSize(trades),
  }
}

// One person's limits. Failing to read them never stops the levels.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the web app's and Deno's Supabase clients are different types
export async function readLimits(db: { from: (table: string) => any }, userId: string, day: string): Promise<Limits> {
  try {
    const [a, p, t] = await Promise.all([
      db.from('accounts').select('status, daily_loss_limit, pending_changes, pending_effective_date').eq('user_id', userId).eq('status', 'active'),
      db.from('trading_plan').select('max_loss_per_trade, rules_from').eq('user_id', userId).maybeSingle(),
      db.from('trades').select('symbol, entry_qty').eq('user_id', userId).order('date', { ascending: false }).order('time', { ascending: false }).limit(30),
    ])
    return a.error || !a.data || p.error || t.error || !t.data ? 'unread' : limitsFrom(a.data, p.data, t.data, day)
  } catch { return 'unread' }
}

const cash = (x: number) => `$${Math.round(x).toLocaleString('en-US')}`
const px = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const PER_TRADE = (x: number) => `your own ${cash(x)} max loss per trade`
const DAILY = (x: number) => `your ${cash(x)} daily limit`

// The tighter of the two limits, and the other one.
function tightest(l: { daily: number | null; perTrade: number | null }) {
  const all = [...(l.perTrade !== null ? [{ usd: l.perTrade, name: PER_TRADE(l.perTrade) }] : []), ...(l.daily !== null ? [{ usd: l.daily, name: DAILY(l.daily) }] : [])]
    .sort((a, b) => a.usd - b.usd)
  return { cap: all[0] ?? null, other: all[1] ?? null }
}

export const sizeOf = (limits: Limits) => (limits === 'unread' ? 1 : limits.contracts)
export const riskLabel = (limits: Limits) => (sizeOf(limits) > 1 ? `Risk with your ${sizeOf(limits)} contracts` : 'Risk per contract')
export const withSize = (n: number) => (n > 1 ? `with your ${n} contracts` : 'per contract')
// Whether trading just one would fix it.
const single = (n: number, one: number, cap: number) => (n <= 1 ? '' : one > cap ? ` Even 1 contract (${cash(one)}) is over it.` : ` 1 contract (${cash(one)}) fits.`)

// A trade whose entry and stop are known: a warning only when their usual size risks more than a limit.
export function overLimit(entry: number, stop: number, limits: Limits): string | null {
  if (limits === 'unread') return null
  const n = limits.contracts, one = Math.abs(entry - stop) * POINT_USD, risk = one * n, { cap, other } = tightest(limits)
  if (!cap || risk <= cap.usd) return null
  return `Over ${cap.name}: this risks ${cash(risk)} ${withSize(n)}.${single(n, one, cap.usd)}${other && risk > other.usd ? ` It’s over ${other.name} too.` : ''}`
}

export interface MoveRisk { risk: string; warning: string | null; note: string | null }

// The big move, whose risk depends on the 10:30 price. `open` gives the exact prices that still fit.
export function moveRisk(normal: number, open: number | null, limits: Limits): MoveRisk {
  const least = open !== null ? moveLevels(open, normal).long - open : MOVE * normal // points
  const typical = MOVE_TYPICAL * normal, n = sizeOf(limits), perPoint = POINT_USD * n
  const risk = `${cash(least * perPoint)} at least, about ${cash(typical * perPoint)} typically`
  if (limits === 'unread') return { risk, warning: null, note: 'Your limits couldn’t be read, so check this against them yourself.' }
  const { cap, other } = tightest(limits)
  if (!cap) return { risk, warning: null, note: 'No daily limit or max loss per trade is saved in the journal, so this isn’t checked against one.' }
  const room = cap.usd / perPoint
  if (least > room) {
    const too = !other ? '' : least * perPoint > other.usd ? ` It’s over ${other.name} too.` : typical * perPoint > other.usd ? ` It’s usually over ${other.name} too.` : ''
    return { risk, warning: `Over ${cap.name}: even the smallest version risks ${cash(least * perPoint)} ${withSize(n)}.${single(n, least * POINT_USD, cap.usd)}${too} ${n > 1 && least * POINT_USD <= cap.usd ? `By your limits, there’s no trade here at ${n} contracts today.` : 'By your limits, there’s no trade here today.'}`, note: null }
  }
  let fits = `It fits only if the 10:30 price is within ${Math.floor(room).toLocaleString('en-US')} points of the 9:30 open.`
  if (open !== null) {
    const l = moveLevels(open, normal), top = Math.floor((open + room) / TICK + 1e-9) * TICK, bottom = Math.ceil((open - room) / TICK - 1e-9) * TICK
    fits = `It fits only if the 10:30 price is ${px(l.long)} to ${px(top)} for a long, or ${px(bottom)} to ${px(l.short)} for a short.`
  }
  const text = `${typical > room ? 'Usually over' : 'Usually within'} ${cap.name}${n > 1 ? ` with your ${n} contracts` : ''}. ${fits} Losses already taken today leave less room.`
  return typical > room ? { risk, warning: text, note: null } : { risk, warning: null, note: text }
}
