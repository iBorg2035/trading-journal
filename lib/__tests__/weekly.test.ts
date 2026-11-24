import { describe, it, expect } from 'vitest'
import { isISODate, mondayOf, weekLabel, dayLabel, summarizeWeek } from '@/lib/weekly'

describe('weeks', () => {
  it('finds the Monday of any day, Sunday included', () => {
    expect(mondayOf('2026-11-23')).toBe('2026-11-23') // Monday
    expect(mondayOf('2026-11-27')).toBe('2026-11-23') // Friday
    expect(mondayOf('2026-11-28')).toBe('2026-11-23') // Saturday
    expect(mondayOf('2026-11-29')).toBe('2026-11-23') // Sunday closes the week
    expect(mondayOf('2027-01-01')).toBe('2026-12-28') // across a year boundary
  })

  it('validates dates strictly', () => {
    expect(isISODate('2026-11-23')).toBe(true)
    expect(isISODate('2026-02-30')).toBe(false)
    expect(isISODate('2026-11-2')).toBe(false)
    expect(isISODate(undefined)).toBe(false)
  })

  it('labels weeks and days without zone drift', () => {
    expect(weekLabel('2026-11-23')).toBe('Nov 23 – Nov 27, 2026')
    expect(dayLabel('2026-11-24')).toBe('Tue, Nov 24')
  })
})

describe('summarizeWeek', () => {
  it('totals the week and picks best and worst trading days', () => {
    const s = summarizeWeek([
      { date: '2026-11-22', time: '19:00:00', net_pnl: 100 }, // Sunday evening = Monday
      { date: '2026-11-23', time: '09:30:00', net_pnl: -40 },
      { date: '2026-11-24', time: '10:00:00', net_pnl: -200 },
      { date: '2026-11-24', time: '11:00:00', net_pnl: 50 },
      { date: '2026-11-25', time: '10:00:00', net_pnl: 0 },
      { date: '2026-11-25', time: '10:30:00', net_pnl: null }, // open
    ])
    expect(s).toMatchObject({
      count: 5, wins: 2, losses: 2, winRate: 40, netPnl: -90,
      profitFactor: 0.63, avgWin: 75, avgLoss: -120, days: 3,
      bestDay: { date: '2026-11-23', pnl: 60 },
      worstDay: { date: '2026-11-24', pnl: -150 },
    })
  })

  it('has no profit factor without losses, and no best/worst on a flat week', () => {
    expect(summarizeWeek([{ date: '2026-11-23', time: '09:30:00', net_pnl: 10 }])).toMatchObject({ profitFactor: null, worstDay: null })
    expect(summarizeWeek([])).toMatchObject({ count: 0, winRate: 0, profitFactor: null, bestDay: null, worstDay: null })
  })
})
