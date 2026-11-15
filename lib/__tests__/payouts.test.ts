import { describe, it, expect } from 'vitest'
import { computePayoutEligibility, type PayoutRules } from '@/lib/payouts'
import type { RiskTrade } from '@/lib/risk'
import type { Payout, PayoutStatus } from '@/lib/types'

const rules: PayoutRules = {
  label: 'Test', minTradingDays: 3, qualifyingDayProfit: 250, minQualifyingDays: 2,
  consistencyPct: 0.5, safetyNet: 52100, minPayout: 500, firstPayoutCap: 1500,
}
const tr = (date: string, net_pnl: number, time: string | null = '10:00'): RiskTrade => ({ date, time, created_at: null, net_pnl })
const payout = (requested_on: string, status: PayoutStatus, amount = 1000): Payout =>
  ({ id: requested_on + status, account_id: 'a', requested_on, amount, status, paid_on: null, notes: null, created_at: requested_on })
const check = (e: ReturnType<typeof computePayoutEligibility>, prefix: string) => e.checks.find(c => c.name.startsWith(prefix))!

describe('computePayoutEligibility', () => {
  const good = [tr('2026-11-02', 300), tr('2026-11-03', 300), tr('2026-11-04', 400)]

  it('eligible first payout is capped and limited by the safety net', () => {
    const e = computePayoutEligibility(rules, good, [], 53000)
    expect(e.since).toBeNull()
    expect(e.windowProfit).toBe(1000)
    expect(e.qualifyingDays).toBe(3)
    expect(e.bestDayPct).toBeCloseTo(0.4)
    expect(e.eligible).toBe(true)
    expect(e.payoutNumber).toBe(1)
    expect(e.maxRequest).toBe(900) // 53000 - 52100 safety net, under the 1500 cap
    expect(computePayoutEligibility(rules, good, [], 60000).maxRequest).toBe(1500)
  })

  it('groups trades by trading day (evening trades roll forward)', () => {
    const e = computePayoutEligibility(rules, [tr('2026-11-01', 100, '19:00'), tr('2026-11-02', 200)], [], 53000)
    expect(e.days).toEqual([{ date: '2026-11-02', pnl: 300 }])
  })

  it('the window restarts after the last non-denied payout; denied ones are ignored', () => {
    const e = computePayoutEligibility(rules, good, [payout('2026-11-03', 'paid'), payout('2026-11-04', 'denied')], 60000)
    expect(e.since).toBe('2026-11-03')
    expect(e.days.map(d => d.date)).toEqual(['2026-11-04'])
    expect(check(e, '3 trading days').ok).toBe(false)
    expect(e.eligible).toBe(false)
    expect(e.maxRequest).toBe(0)
    expect(e.payoutNumber).toBe(2)
  })

  it('no first-payout cap after the first payout', () => {
    const after = [tr('2026-11-05', 300), tr('2026-11-06', 300), tr('2026-11-09', 400)]
    const e = computePayoutEligibility(rules, [...good, ...after], [payout('2026-11-04', 'paid')], 60000)
    expect(e.eligible).toBe(true)
    expect(e.maxRequest).toBe(7900)
  })

  it('fails consistency when one day is over the limit share of profit', () => {
    const e = computePayoutEligibility(rules, [tr('2026-11-02', 300), tr('2026-11-03', 300), tr('2026-11-04', 1000)], [], 60000)
    expect(e.bestDayPct).toBeCloseTo(0.625)
    expect(check(e, 'Consistency').ok).toBe(false)
    expect(e.eligible).toBe(false)
  })

  it('counts only days at or above the qualifying profit', () => {
    const e = computePayoutEligibility(rules, [tr('2026-11-02', 249.99), tr('2026-11-03', 250), tr('2026-11-04', 100)], [], 60000)
    expect(e.qualifyingDays).toBe(1)
    expect(check(e, '2 days with').ok).toBe(false)
  })

  it('a pending (requested) payout blocks a new request', () => {
    const after = [tr('2026-11-05', 300), tr('2026-11-06', 300), tr('2026-11-09', 400)]
    const e = computePayoutEligibility(rules, [...good, ...after], [payout('2026-11-04', 'requested')], 60000)
    expect(check(e, 'No pending payout').ok).toBe(false)
    expect(e.eligible).toBe(false)
  })

  it('requires the minimum payout balance', () => {
    const e = computePayoutEligibility(rules, good, [], 52599)
    expect(check(e, 'Minimum payout balance').ok).toBe(false)
  })
})
