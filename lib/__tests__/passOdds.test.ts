import { describe, it, expect } from 'vitest'
import { simulateOdds, dailyPnls, weekdaysBetween, type OddsInput } from '@/lib/passOdds'

const base: OddsInput = {
  balance: 50000, highWaterMark: 50000, trailing: 2000, locksAtInitial: true, lockAt: 50100,
  floor: 48000, target: 53000, days: [500], horizon: 60, runs: 500,
}

describe('simulateOdds', () => {
  it('always passes when every day wins, on the expected day', () => {
    const r = simulateOdds(base)!
    expect(r).toMatchObject({ pass: 1, bust: 0, neither: 0, medianDaysToPass: 6 })
  })

  it('always busts when every day loses', () => {
    const r = simulateOdds({ ...base, days: [-500] })!
    expect(r).toMatchObject({ pass: 0, bust: 1, medianDaysToBust: 4 })
  })

  it('uses days as they happened (no daily-limit cap)', () => {
    expect(simulateOdds({ ...base, days: [-2500] })!.medianDaysToBust).toBe(1)
  })

  it('trails the floor up and stops at the lock', () => {
    // Up 1,500 (floor trails to 49,500), then a -1,600 day: 49,900 survives...
    expect(simulateOdds({ ...base, target: null, days: [1500], horizon: 1 })!.bust).toBe(0)
    // ...while two +1,500 days lock the floor at 50,100, so a -2,950 day busts (50,050).
    const path = simulateOdds({ ...base, target: null, days: [1500, 1500, -2950], horizon: 3, runs: 3000 })!
    expect(path.bust).toBeGreaterThan(0)
  })

  it('reports "neither" at the horizon and is repeatable', () => {
    const r = simulateOdds({ ...base, days: [100, -100], horizon: 5 })!
    expect(r.neither).toBe(1)
    const mixed = { ...base, days: [600, -400, 200, -700, 900] }
    expect(simulateOdds(mixed)).toEqual(simulateOdds(mixed))
  })

  it('needs data', () => {
    expect(simulateOdds({ ...base, days: [] })).toBeNull()
  })
})

describe('helpers', () => {
  it('sums P&L by trading day', () => {
    expect(dailyPnls([
      { date: '2026-11-22', time: '19:00:00', net_pnl: 100 }, // Sunday evening = Monday
      { date: '2026-11-23', time: '10:00:00', net_pnl: -40 },
      { date: '2026-11-23', time: '11:00:00', net_pnl: null },
      { date: '2026-11-24', time: '10:00:00', net_pnl: 25.5 },
    ]).sort()).toEqual([25.5, 60])
  })

  it('counts weekdays', () => {
    expect(weekdaysBetween('2026-11-24', '2026-11-27')).toBe(3) // Wed, Thu, Fri
    expect(weekdaysBetween('2026-11-27', '2026-11-30')).toBe(1) // Mon
    expect(weekdaysBetween('2026-11-27', '2026-11-27')).toBe(0)
  })
})
