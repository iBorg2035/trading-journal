import { describe, it, expect } from 'vitest'
import { STATIC_CALENDAR } from '@/lib/marketCalendar'
import { computeCombos, attributes, hourLabel, holdMinutes, holdLabel } from '@/lib/combos'

const trade = (date: string, time: string, symbol: string, side: string, net_pnl: number, extra: Record<string, unknown> = {}) =>
  ({ date, time, exit_time: null, symbol, side, net_pnl, account_id: 'a', ...extra })

describe('attribute labels', () => {
  it('labels hours, hold times and sequence position', () => {
    expect(hourLabel('09:45:00')).toBe('9am–10am')
    expect(hourLabel('23:10')).toBe('11pm–12am')
    expect(hourLabel(null)).toBeNull()
    expect(holdMinutes('09:30:00', '09:42:30')).toBeCloseTo(12.5)
    expect(holdMinutes('23:50', '00:05')).toBe(15) // crosses midnight
    expect(holdLabel(0.5)).toBe('Held < 1 min')
    expect(holdLabel(90)).toBe('Held 1 h+')

    const ts = [
      trade('2026-11-20', '09:31:00', 'MNQ', 'long', -50),
      trade('2026-11-20', '09:40:00', 'MNQ', 'short', -40),
      trade('2026-11-20', '10:05:00', 'MNQ', 'long', 30),
      trade('2026-11-22', '19:00:00', 'MNQ', 'long', 10), // Sunday evening = Monday's session
    ]
    const a = attributes(ts, STATIC_CALENDAR)
    expect(a.get(ts[0])!.previous).toBe('First trade of day')
    expect(a.get(ts[1])!.previous).toBe('After a loss')
    expect(a.get(ts[2])!.previous).toBe('After 2+ losses')
    expect(a.get(ts[2])!.tradeNumber).toBe('3rd trade of day')
    expect(a.get(ts[3])!.weekday).toBe('Monday')
    expect(a.get(ts[0])!.weekday).toBe('Friday')
  })
})

describe('computeCombos', () => {
  // MNQ loses on Fridays only; MES and other days are fine.
  const ts = [
    ...Array.from({ length: 6 }, (_, i) => trade('2026-11-20', `10:0${i}:00`, 'MNQ', 'long', -100)),     // Fri MNQ
    ...Array.from({ length: 6 }, (_, i) => trade('2026-11-19', `10:0${i}:00`, 'MNQ', 'long', 120)),      // Thu MNQ
    ...Array.from({ length: 6 }, (_, i) => trade('2026-11-20', `11:0${i}:00`, 'MES', 'short', 40)),      // Fri MES
    ...Array.from({ length: 6 }, (_, i) => trade('2026-11-19', `11:0${i}:00`, 'MES', 'short', 30)),      // Thu MES
  ]

  it('finds the losing pair neither attribute shows alone', () => {
    const r = computeCombos(ts, { calendar: STATIC_CALENDAR, minTrades: 5 })
    expect(r.dimensions).toEqual(expect.arrayContaining(['symbol', 'weekday', 'side']))
    const worst = r.worst[0]
    expect(worst.netPnl).toBe(-600)
    expect(worst.count).toBe(6)
    expect(worst.values).toEqual(expect.arrayContaining(['MNQ', 'Friday']))
    expect(r.best[0].netPnl).toBeGreaterThan(0)
  })

  it('respects the minimum sample and keeps the list varied', () => {
    expect(computeCombos(ts, { calendar: STATIC_CALENDAR, minTrades: 7 }).worst).toEqual([])
    const r = computeCombos(ts, { calendar: STATIC_CALENDAR, minTrades: 5, top: 10, maxPerValue: 2 })
    for (const value of ['MNQ', 'Friday', 'Long']) {
      expect(r.worst.filter(c => c.values.includes(value)).length).toBeLessThanOrEqual(2)
    }
  })

  it('skips dimensions with a single value and same-family pairs', () => {
    const one = ts.filter(t => t.symbol === 'MNQ')
    const r = computeCombos(one, { calendar: STATIC_CALENDAR, minTrades: 5 })
    expect(r.dimensions).not.toContain('symbol')
    expect(r.worst.every(c => !(c.dims.includes('hour') && c.dims.includes('session')))).toBe(true)
  })
})
