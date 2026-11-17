import { describe, it, expect, vi, afterEach } from 'vitest'
import { filterByPeriod, filterByDateRange } from '@/lib/periods'

// Runs with TZ=America/New_York (vitest.config.ts): filterByPeriod reads the local
// clock on purpose, as it does in the trader's browser.
const rows = [
  { id: 'sun-eve', date: '2026-11-01', time: '19:00' },  // Sunday evening -> Monday's trading day
  { id: 'sun-am', date: '2026-11-01', time: '10:00' },   // Sunday (calendar = trading day)
  { id: 'mon', date: '2026-11-02', time: '10:00' },
  { id: 'sat-eve', date: '2026-10-31', time: '19:00' },  // -> Sunday Nov 1
  { id: 'oct', date: '2026-10-30', time: '10:00' },
  { id: 'nye', date: '2025-12-31', time: '19:00' },      // -> 2026-01-01
  { id: 'old', date: '2025-12-31', time: '10:00' },
  { id: 'journal', date: '2026-11-02' },                 // no time (journal day)
]
const ids = (r: { id: string }[]) => r.map(x => x.id)

afterEach(() => { vi.useRealTimers() })

describe('filterByPeriod (trading-day semantics)', () => {
  it('Today includes a Sunday-evening trade on Monday', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-02T10:00:00'))
    expect(ids(filterByPeriod(rows, 'Today'))).toEqual(['sun-eve', 'mon', 'journal'])
  })

  it('Today rolls to the next trading day at 18:00', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-02T18:30:00'))
    expect(ids(filterByPeriod(rows, 'Today'))).toEqual([])
  })

  it('Week starts on Sunday', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-02T10:00:00'))
    expect(ids(filterByPeriod(rows, 'Week'))).toEqual(['sun-eve', 'sun-am', 'mon', 'sat-eve', 'journal'])
  })

  it('Month and YTD use the trading date', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-02T10:00:00'))
    expect(ids(filterByPeriod(rows, 'Month'))).toEqual(['sun-eve', 'sun-am', 'mon', 'sat-eve', 'journal'])
    expect(ids(filterByPeriod(rows, 'YTD'))).toEqual(['sun-eve', 'sun-am', 'mon', 'sat-eve', 'oct', 'nye', 'journal'])
  })
})

describe('filterByDateRange (trading-day basis)', () => {
  it('a one-day range matches that trading day, including the prior evening session', () => {
    expect(ids(filterByDateRange(rows, '2026-11-02', '2026-11-02'))).toEqual(['sun-eve', 'mon', 'journal'])
    expect(ids(filterByDateRange(rows, '2026-11-01', '2026-11-01'))).toEqual(['sun-am', 'sat-eve'])
  })
  it('open-ended bounds', () => {
    expect(ids(filterByDateRange(rows, '', ''))).toEqual(ids(rows))
    expect(ids(filterByDateRange(rows, '', '2025-12-31'))).toEqual(['old'])
    expect(ids(filterByDateRange(rows, '2026-01-01', ''))).toEqual(['sun-eve', 'sun-am', 'mon', 'sat-eve', 'oct', 'nye', 'journal'])
  })
})
