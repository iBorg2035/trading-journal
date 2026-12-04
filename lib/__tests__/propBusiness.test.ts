import { describe, it, expect } from 'vitest'
import {
  monthlyDates, chargesOf, chargedSoFar, businessSummary, lastAmount, isMissingPropCosts,
  type PropCost, type BusinessAccount, type BusinessPayout,
} from '@/lib/propBusiness'

const TODAY = '2026-12-03'
const acct = (id: string, name: string, kind: BusinessAccount['kind'], status: BusinessAccount['status'], created_at: string): BusinessAccount =>
  ({ id, name, kind, status, created_at })
const cost = (id: string, over: Partial<PropCost>): PropCost =>
  ({ id, account_id: null, category: 'other', label: null, amount: 10, spent_on: '2026-10-01', repeats: 'once', ends_on: null, notes: null, ...over })
const payout = (amount: number, status: BusinessPayout['status'], requested_on: string, paid_on: string | null = null): BusinessPayout =>
  ({ account_id: 'pa1', amount, status, requested_on, paid_on })

describe('monthly billing', () => {
  it('bills on the same day each month, clamped to short months', () => {
    expect(monthlyDates('2027-01-31', '2027-05-01')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
    expect(monthlyDates('2028-01-30', '2028-03-01')).toEqual(['2028-01-30', '2028-02-29'])
    expect(monthlyDates('2026-11-15', '2027-02-14')).toEqual(['2026-11-15', '2026-12-15', '2027-01-15'])
    expect(monthlyDates('2026-12-05', '2026-12-04')).toEqual([])
  })

  it('counts charges up to today or the end date, and nothing in the future', () => {
    const sub = cost('s', { amount: 40, spent_on: '2026-10-15', repeats: 'monthly' })
    expect(chargesOf(sub, TODAY).map(c => c.date)).toEqual(['2026-10-15', '2026-11-15'])
    expect(chargesOf({ ...sub, ends_on: '2026-10-31' }, TODAY).map(c => c.date)).toEqual(['2026-10-15'])
    expect(chargesOf({ ...sub, ends_on: '2026-11-15' }, TODAY).map(c => c.date)).toEqual(['2026-10-15', '2026-11-15'])
    expect(chargedSoFar(sub, '2027-01-20')).toBe(160)
    expect(chargesOf(cost('f', { spent_on: '2026-12-05' }), TODAY)).toEqual([])
    expect(chargesOf(cost('o', { spent_on: '2026-12-03' }), TODAY)).toHaveLength(1)
  })
})

describe('businessSummary', () => {
  const accounts = [
    acct('me', 'Personal', 'personal', 'active', '2026-10-01T10:00:00Z'),
    acct('e6', 'APEX-655162-06', 'evaluation', 'failed', '2026-10-10T10:00:00Z'),
    acct('pa1', 'PA-APEX-655162-01', 'performance', 'failed', '2026-10-10T11:00:00Z'),
    acct('e7', 'APEX-655162-07', 'evaluation', 'failed', '2026-11-02T10:00:00Z'),
    acct('e18', 'APEX-655162-18', 'evaluation', 'active', '2026-12-01T10:00:00Z'),
  ]
  const costs = [
    cost('c1', { account_id: 'e6', category: 'evaluation', amount: 35, spent_on: '2026-10-01' }),
    cost('c2', { account_id: 'pa1', category: 'activation', amount: 130, spent_on: '2026-10-12' }),
    cost('c3', { account_id: 'e7', category: 'evaluation', amount: 35, spent_on: '2026-11-02', repeats: 'monthly' }), // failed, still billing
    cost('c4', { account_id: 'e7', category: 'reset', amount: 80, spent_on: '2026-11-10' }),
    cost('c5', { category: 'subscription', label: 'SyncFutures', amount: 40, spent_on: '2026-10-15', repeats: 'monthly', ends_on: '2026-11-20' }),
    cost('c6', { account_id: 'e18', category: 'evaluation', amount: 35, spent_on: '2026-12-05' }), // not charged yet
  ]
  const payouts = [
    payout(1500, 'approved', '2026-10-26'),   // approved, not marked paid: still money earned
    payout(500, 'requested', '2026-12-01'),   // pending
    payout(700, 'denied', '2026-11-01'),      // never happened
  ]
  const s = businessSummary(accounts, costs, payouts, TODAY)

  it('sets everything spent against payouts', () => {
    expect([s.spent, s.paidOut, s.pending, s.net, s.charges, s.payoutsEarned]).toEqual([395, 1500, 500, 1105, 7, 1])
    expect(s.byCategory).toEqual([
      { category: 'activation', spent: 130, charges: 1 },
      { category: 'evaluation', spent: 105, charges: 3 },
      { category: 'reset', spent: 80, charges: 1 },
      { category: 'subscription', spent: 80, charges: 2 },
    ])
  })

  it('splits it by account, oldest first, with unassigned costs last', () => {
    expect(s.accounts.map(r => [r.name, r.spent, r.paidOut, r.pending, r.net, r.costs])).toEqual([
      ['APEX-655162-06', 35, 0, 0, -35, 1],
      ['PA-APEX-655162-01', 130, 1500, 500, 1370, 1],
      ['APEX-655162-07', 150, 0, 0, -150, 2],
      ['APEX-655162-18', 0, 0, 0, 0, 1],
      ['Not tied to an account', 80, 0, 0, -80, 1],
    ])
    expect(s.accounts.reduce((t, r) => t + r.spent, 0)).toBe(s.spent)
  })

  it('works out the all-in cost of a funded account', () => {
    expect([s.funded, s.evaluations, s.costPerFunded]).toEqual([1, 3, 395])
  })

  it('tracks the running total by day and by month', () => {
    expect(s.since).toBe('2026-10-01')
    expect(s.timeline.map(p => [p.date, p.total])).toEqual([
      ['2026-09-30', 0], ['2026-10-01', -35], ['2026-10-12', -165], ['2026-10-15', -205], ['2026-10-26', 1295],
      ['2026-11-02', 1260], ['2026-11-10', 1180], ['2026-11-15', 1140], ['2026-12-02', 1105], ['2026-12-03', 1105],
    ])
    expect(s.months).toEqual([
      { month: '2026-10', spent: 205, paidOut: 1500, net: 1295, total: 1295 },
      { month: '2026-11', spent: 155, paidOut: 0, net: -155, total: 1140 },
      { month: '2026-12', spent: 35, paidOut: 0, net: -35, total: 1105 },
    ])
  })

  it('flags monthly charges still running on accounts that are done', () => {
    expect(s.stillBilling.map(c => c.id)).toEqual(['c3'])
  })

  it('fills quiet months and handles no data at all', () => {
    const quiet = businessSummary(accounts, [cost('x', { amount: 20, spent_on: '2026-08-20' })], [], TODAY)
    expect(quiet.months.map(m => [m.month, m.spent, m.total])).toEqual([
      ['2026-08', 20, -20], ['2026-09', 0, -20], ['2026-10', 0, -20], ['2026-11', 0, -20], ['2026-12', 0, -20],
    ])
    const none = businessSummary([], [], [], TODAY)
    expect([none.spent, none.net, none.since, none.costPerFunded, none.months, none.timeline, none.accounts]).toEqual([0, 0, null, null, [], [], []])
  })

  it('suggests the amount last used for a category', () => {
    expect(lastAmount(costs, 'evaluation')).toBe(35)
    expect(lastAmount([...costs, cost('c7', { category: 'reset', amount: 99, spent_on: '2026-11-30' })], 'reset')).toBe(99)
    expect(lastAmount(costs, 'other')).toBeNull()
  })

  it('recognises the missing-table error', () => {
    expect(isMissingPropCosts("Could not find the table 'public.prop_costs' in the schema cache")).toBe(true)
    expect(isMissingPropCosts('relation "prop_costs" does not exist')).toBe(true)
    expect(isMissingPropCosts('permission denied for table prop_costs')).toBe(false)
  })
})
