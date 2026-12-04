// The prop "business": what evaluations, activations, resets and subscriptions cost
// (table prop_costs) against the payouts taken (table payouts). P&L inside a prop
// account isn't money until it's paid out, so the business makes money only when
// payouts beat everything spent. Pure: the Business page and its tests use it.

import { shiftDateISO } from './risk'

export const PROP_COSTS_MIGRATION = 'supabase/migrations/20261203000000_prop_costs.sql'

export type CostCategory = 'evaluation' | 'activation' | 'reset' | 'subscription' | 'other'
export const COST_CATEGORIES: CostCategory[] = ['evaluation', 'activation', 'reset', 'subscription', 'other']
export const CATEGORY_LABEL: Record<CostCategory, string> = {
  evaluation: 'Evaluation fee',
  activation: 'Activation fee',
  reset: 'Reset',
  subscription: 'Subscription',
  other: 'Other',
}

export interface PropCost {
  id: string
  account_id: string | null   // null: not tied to one account
  category: CostCategory
  label: string | null        // e.g. "SyncFutures"
  amount: number
  spent_on: string            // the charge (monthly: the first one)
  repeats: 'once' | 'monthly'
  ends_on: string | null      // monthly: last charge on or before this day
  notes: string | null
}

export interface BusinessAccount {
  id: string
  name: string
  kind: 'evaluation' | 'performance' | 'personal'
  status: 'active' | 'passed' | 'failed' | 'closed'
  created_at: string
}

export interface BusinessPayout {
  account_id: string
  amount: number
  status: 'requested' | 'approved' | 'paid' | 'denied'
  requested_on: string
  paid_on: string | null
}

// Missing table (migration not run yet): PostgREST says "schema cache" / 42P01.
export const isMissingPropCosts = (msg: string | null | undefined) =>
  !!msg && /prop_costs/.test(msg) && /schema cache|does not exist|42P01|PGRST205/i.test(msg)

const pad = (n: number) => String(n).padStart(2, '0')
const cents = (n: number) => Math.round(n * 100) / 100

// Billing dates of a monthly charge from `start` through `last`, on the same day of
// the month (one started on the 31st bills on the last day of shorter months).
export function monthlyDates(start: string, last: string): string[] {
  const [y0, m0, d0] = start.split('-').map(Number)
  const out: string[] = []
  for (let i = 0; i < 1200; i++) {
    const y = y0 + Math.floor((m0 - 1 + i) / 12)
    const m = ((m0 - 1 + i) % 12) + 1
    const date = `${y}-${pad(m)}-${pad(Math.min(d0, new Date(Date.UTC(y, m, 0)).getUTCDate()))}`
    if (date > last) break
    out.push(date)
  }
  return out
}

export interface Charge { cost: PropCost; date: string }

// What a cost has charged so far: once, or every month from spent_on until ends_on
// (or today). Nothing dated after today counts yet.
export function chargesOf(cost: PropCost, today: string): Charge[] {
  if (cost.spent_on > today) return []
  if (cost.repeats === 'once') return [{ cost, date: cost.spent_on }]
  const last = cost.ends_on && cost.ends_on < today ? cost.ends_on : today
  return monthlyDates(cost.spent_on, last).map(date => ({ cost, date }))
}

export const chargedSoFar = (cost: PropCost, today: string) => cents(chargesOf(cost, today).length * cost.amount)

// Approved and paid payouts are money earned (an approved one is on its way);
// requested ones are still pending; denied ones never happened.
export const isEarned = (p: BusinessPayout) => p.status === 'approved' || p.status === 'paid'
export const payoutDay = (p: BusinessPayout) => p.paid_on ?? p.requested_on

export interface AccountRow {
  id: string | null           // null: costs not tied to an account
  name: string
  kind: BusinessAccount['kind'] | null
  status: BusinessAccount['status'] | null
  spent: number
  paidOut: number
  pending: number
  net: number
  costs: number               // cost entries recorded
}

export interface MonthRow { month: string; spent: number; paidOut: number; net: number; total: number }
export interface TimelinePoint { date: string; spent: number; paidOut: number; total: number }

export interface BusinessSummary {
  spent: number
  paidOut: number
  pending: number
  net: number
  charges: number
  payoutsEarned: number       // how many payouts count as earned
  byCategory: { category: CostCategory; spent: number; charges: number }[] // largest first
  accounts: AccountRow[]      // oldest account first; unassigned costs last
  funded: number              // funded (performance) accounts
  evaluations: number         // evaluation accounts
  costPerFunded: number | null
  since: string | null        // first charge or payout
  months: MonthRow[]          // every month from `since` through today, oldest first
  timeline: TimelinePoint[]   // running net after each day with activity, from 0
  stillBilling: PropCost[]    // monthly, no end date, on an account that is no longer active
}

const add = <K>(m: Map<K, number>, k: K, v: number) => m.set(k, (m.get(k) ?? 0) + v)

export function businessSummary(accounts: BusinessAccount[], costs: PropCost[], payouts: BusinessPayout[], today: string): BusinessSummary {
  const known = new Map(accounts.map(a => [a.id, a]))
  const owner = (id: string | null) => (id && known.has(id) ? id : null)
  const charges = costs.flatMap(c => chargesOf(c, today))
  const earned = payouts.filter(isEarned)

  const spentBy = new Map<string | null, number>()
  const costsBy = new Map<string | null, number>()
  const paidBy = new Map<string | null, number>()
  const pendingBy = new Map<string | null, number>()
  for (const ch of charges) add(spentBy, owner(ch.cost.account_id), ch.cost.amount)
  for (const c of costs) add(costsBy, owner(c.account_id), 1)
  for (const p of earned) add(paidBy, owner(p.account_id), p.amount)
  for (const p of payouts) if (p.status === 'requested') add(pendingBy, owner(p.account_id), p.amount)

  const row = (id: string | null, name: string, a: BusinessAccount | null): AccountRow => {
    const spent = cents(spentBy.get(id) ?? 0), paidOut = cents(paidBy.get(id) ?? 0)
    return {
      id, name, kind: a?.kind ?? null, status: a?.status ?? null,
      spent, paidOut, pending: cents(pendingBy.get(id) ?? 0), net: cents(paidOut - spent), costs: costsBy.get(id) ?? 0,
    }
  }
  // Personal accounts aren't part of the prop business unless money was put against them.
  const rows = accounts
    .filter(a => a.kind !== 'personal' || costsBy.has(a.id) || paidBy.has(a.id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.name.localeCompare(b.name))
    .map(a => row(a.id, a.name, a))
  if (costsBy.has(null) || paidBy.has(null)) rows.push(row(null, 'Not tied to an account', null))

  const byCat = new Map<CostCategory, { spent: number; charges: number }>()
  for (const ch of charges) {
    const c = byCat.get(ch.cost.category) ?? { spent: 0, charges: 0 }
    byCat.set(ch.cost.category, { spent: c.spent + ch.cost.amount, charges: c.charges + 1 })
  }
  const byCategory = [...byCat.entries()]
    .map(([category, v]) => ({ category, spent: cents(v.spent), charges: v.charges }))
    .sort((a, b) => b.spent - a.spent || COST_CATEGORIES.indexOf(a.category) - COST_CATEGORIES.indexOf(b.category))

  // Money in and out by day, then by month and as a running total.
  const days = new Map<string, { spent: number; paidOut: number }>()
  const day = (d: string) => days.get(d) ?? days.set(d, { spent: 0, paidOut: 0 }).get(d)!
  for (const ch of charges) day(ch.date).spent += ch.cost.amount
  for (const p of earned) day(payoutDay(p)).paidOut += p.amount
  const dates = [...days.keys()].sort()
  const since = dates[0] ?? null

  const timeline: TimelinePoint[] = []
  let total = 0
  if (since) timeline.push({ date: shiftDateISO(since, -1), spent: 0, paidOut: 0, total: 0 })
  for (const d of dates) {
    const v = days.get(d)!
    total += v.paidOut - v.spent
    timeline.push({ date: d, spent: cents(v.spent), paidOut: cents(v.paidOut), total: cents(total) })
  }
  const last = timeline[timeline.length - 1]
  if (last && last.date < today) timeline.push({ date: today, spent: 0, paidOut: 0, total: last.total })

  const months: MonthRow[] = []
  if (since) {
    const end = (dates[dates.length - 1] > today ? dates[dates.length - 1] : today).slice(0, 7)
    let running = 0
    for (let m = since.slice(0, 7); m <= end; m = shiftMonth(m)) {
      const inMonth = dates.filter(d => d.startsWith(m)).map(d => days.get(d)!)
      const spent = cents(inMonth.reduce((s, v) => s + v.spent, 0))
      const paidOut = cents(inMonth.reduce((s, v) => s + v.paidOut, 0))
      running += paidOut - spent
      months.push({ month: m, spent, paidOut, net: cents(paidOut - spent), total: cents(running) })
    }
  }

  const spent = cents(charges.reduce((s, ch) => s + ch.cost.amount, 0))
  const paidOut = cents(earned.reduce((s, p) => s + p.amount, 0))
  const funded = accounts.filter(a => a.kind === 'performance').length
  return {
    spent,
    paidOut,
    pending: cents(payouts.filter(p => p.status === 'requested').reduce((s, p) => s + p.amount, 0)),
    net: cents(paidOut - spent),
    charges: charges.length,
    payoutsEarned: earned.length,
    byCategory,
    accounts: rows,
    funded,
    evaluations: accounts.filter(a => a.kind === 'evaluation').length,
    costPerFunded: funded ? cents(spent / funded) : null,
    since,
    months,
    timeline,
    stillBilling: costs.filter(c => c.repeats === 'monthly' && !c.ends_on && c.spent_on <= today
      && !!c.account_id && known.has(c.account_id) && known.get(c.account_id)!.status !== 'active'),
  }
}

// "2026-12" → "2027-01"
function shiftMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`
}

// What the form suggests for a new cost: the amount last used for that category.
export function lastAmount(costs: PropCost[], category: CostCategory): number | null {
  const same = costs.filter(c => c.category === category).sort((a, b) => b.spent_on.localeCompare(a.spent_on))
  return same[0]?.amount ?? null
}
