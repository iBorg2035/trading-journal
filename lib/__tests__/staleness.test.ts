import { describe, it, expect } from 'vitest'
import { isTradingDay, tradingDaysBetween, staleness, STALE_AFTER_DAYS } from '@/lib/staleness'

describe('trading days', () => {
  it('skips weekends and full closures, keeps early closes', () => {
    expect(isTradingDay('2026-11-21')).toBe(false) // Saturday
    expect(isTradingDay('2026-11-26')).toBe(true)  // Thanksgiving: early close
    expect(isTradingDay('2026-12-25')).toBe(false) // Christmas: closed
    expect(isTradingDay('2026-11-24')).toBe(true)
  })

  it('counts days strictly between two dates', () => {
    expect(tradingDaysBetween('2026-11-16', '2026-11-24')).toBe(5) // 17, 18, 19, 20, 23
    expect(tradingDaysBetween('2026-11-20', '2026-11-23')).toBe(0) // Fri → Mon
    expect(tradingDaysBetween('2026-12-23', '2026-12-28')).toBe(1) // 24 (25 closed)
    expect(tradingDaysBetween('2026-11-24', '2026-11-24')).toBe(0)
  })
})

describe('staleness', () => {
  const acct = (id: string, lastDay: string | null) => ({ id, name: `Acct ${id}`, lastDay })

  it('flags a journal with no trades for 2+ full trading days', () => {
    const s = staleness([acct('a', '2026-11-16'), acct('b', '2026-11-16')], '2026-11-24')!
    expect(s.missed).toBe(5)
    expect(s.lastDay).toBe('2026-11-16')
    expect(s.lagging).toEqual([])
    // Day 1 of a gap is not flagged; day 2 is.
    expect(staleness([acct('a', '2026-11-16')], '2026-11-18')).toBeNull()
    expect(staleness([acct('a', '2026-11-16')], '2026-11-19')!.missed).toBe(STALE_AFTER_DAYS)
  })

  it('flags accounts left behind by the others', () => {
    const s = staleness([acct('a', '2026-11-16'), acct('b', '2026-11-24'), acct('c', null)], '2026-11-24')!
    expect(s.missed).toBe(0)
    expect(s.lagging).toEqual([{ id: 'a', name: 'Acct a', lastDay: '2026-11-16', behind: 6 }])
    // One day behind is normal (yesterday's trades not logged yet on one account).
    expect(staleness([acct('a', '2026-11-23'), acct('b', '2026-11-24')], '2026-11-24')).toBeNull()
  })

  it('keeps the dismissal signature stable while paused accounts stay paused', () => {
    const day1 = staleness([acct('a', '2026-11-16'), acct('b', '2026-11-23')], '2026-11-24')!
    const day2 = staleness([acct('a', '2026-11-16'), acct('b', '2026-11-24')], '2026-11-25')!
    expect(day2.signature).toBe(day1.signature)
    const resumed = staleness([acct('a', '2026-11-17'), acct('b', '2026-11-24')], '2026-11-25')!
    expect(resumed.signature).not.toBe(day1.signature)
  })

  it('needs trades to judge by', () => {
    expect(staleness([acct('a', null)], '2026-11-24')).toBeNull()
    expect(staleness([], '2026-11-24')).toBeNull()
  })
})
