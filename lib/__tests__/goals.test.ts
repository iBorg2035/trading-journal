import { describe, it, expect } from 'vitest'
import { goalProgress, periodBounds, parseGoalAmount } from '@/lib/goals'

const t = (date: string, time: string, net_pnl: number | null) => ({ date, time, net_pnl })

describe('periodBounds', () => {
  it('uses Monday–Sunday weeks and calendar months', () => {
    expect(periodBounds('week', '2026-11-24')).toEqual({ from: '2026-11-23', to: '2026-11-29' })
    expect(periodBounds('month', '2026-11-24')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(periodBounds('month', '2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })
})

describe('goalProgress', () => {
  const trades = [
    t('2026-11-22', '19:00:00', 300),  // Sunday evening → Monday's session: this week
    t('2026-11-23', '10:00:00', 200),
    t('2026-11-24', '10:00:00', -100),
    t('2026-11-24', '11:00:00', null), // open
    t('2026-11-20', '10:00:00', 999),  // last week
  ]

  it('adds up the period by trading day and measures pace', () => {
    const p = goalProgress(trades, { period: 'week', profit_target: 1000, loss_limit: 1500 }, '2026-11-24')
    expect(p.pnl).toBe(400)
    // 5 trading days this week (Thanksgiving is an early close, still a trading day).
    expect(p.daysTotal).toBe(5)
    expect(p.daysSoFar).toBe(2)
    expect(p.pace).toBe(400)
    expect(p.status).toBe('on_pace')
    expect(p.targetPct).toBeCloseTo(0.4)
    expect(p.limitUsedPct).toBe(0)
  })

  it('reports reached, behind and a hit loss limit', () => {
    expect(goalProgress(trades, { period: 'week', profit_target: 300, loss_limit: null }, '2026-11-24').status).toBe('reached')
    expect(goalProgress(trades, { period: 'week', profit_target: 5000, loss_limit: null }, '2026-11-24').status).toBe('behind')
    const loss = [t('2026-11-23', '10:00:00', -800)]
    const p = goalProgress(loss, { period: 'week', profit_target: 1000, loss_limit: 600 }, '2026-11-24')
    expect(p.status).toBe('limit_hit')
    expect(p.limitUsedPct).toBeCloseTo(800 / 600)
    expect(goalProgress(loss, { period: 'month', profit_target: null, loss_limit: null }, '2026-11-24').status).toBe('no_target')
  })
})

describe('parseGoalAmount', () => {
  it('accepts dollar amounts and blanks', () => {
    expect(parseGoalAmount(' $1,500 ')).toBe(1500)
    expect(parseGoalAmount('')).toBeNull()
    expect(parseGoalAmount('-5')).toBe('invalid')
    expect(parseGoalAmount('abc')).toBe('invalid')
  })
})
