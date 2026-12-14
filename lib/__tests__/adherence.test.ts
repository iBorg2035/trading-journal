import { describe, it, expect } from 'vitest'
import { computeAdherence } from '@/lib/adherence'

const rules = [{ id: 'r1', name: 'Max 2 contracts' }]

describe('computeAdherence', () => {
  it('counts checklist days with no trades in view separately', () => {
    const days = [
      { date: '2026-12-01', checks: [{ rule_id: 'r1', followed: true }] },
      { date: '2026-12-02', checks: [{ rule_id: 'r1', followed: false }] },
      { date: '2026-12-03', checks: [] }, // not recorded
    ]
    const none = computeAdherence(days, rules, [{ date: '2026-11-01', net_pnl: 50 }])
    expect([none.daysWithChecklist, none.daysWithTrades]).toEqual([2, 0])

    const some = computeAdherence(days, rules, [{ date: '2026-12-01', net_pnl: 120 }, { date: '2026-12-02', net_pnl: -40 }])
    expect([some.daysWithChecklist, some.daysWithTrades]).toEqual([2, 2])
    expect([some.allFollowed.days, some.allFollowed.pnl, some.someBroken.pnl]).toEqual([1, 120, -40])
  })
})
