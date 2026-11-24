import { describe, it, expect } from 'vitest'
import { etTimeLabel, holidayOn, eventsOn, upcoming, newsDayBreakdown, holidayText, MARKET_EVENTS, MARKET_HOLIDAYS } from '@/lib/marketCalendar'

describe('market calendar data', () => {
  it('is sorted, unique and well-formed', () => {
    for (const list of [MARKET_HOLIDAYS.map(h => h.date), MARKET_EVENTS.map(e => `${e.date} ${e.time} ${e.kind}`)]) {
      expect([...list].sort()).toEqual(list)
      expect(new Set(list).size).toBe(list.length)
    }
    for (const e of MARKET_EVENTS) expect(e.time).toMatch(/^\d{2}:\d{2}$/)
  })

  it('looks days up', () => {
    expect(holidayOn('2026-11-26')?.close).toBe('13:00')
    expect(holidayText(holidayOn('2026-11-27')!)).toBe('closes early at 1:15 PM ET')
    expect(holidayText(holidayOn('2026-12-25')!)).toBe('closed all day')
    expect(holidayOn('2026-11-24')).toBeNull()
    expect(eventsOn('2026-12-09').map(e => e.kind)).toEqual(['FOMC'])
  })

  it('formats ET times', () => {
    expect(etTimeLabel('08:30')).toBe('8:30 AM ET')
    expect(etTimeLabel('13:00')).toBe('1:00 PM ET')
    expect(etTimeLabel('00:05')).toBe('12:05 AM ET')
  })

  it('finds what is coming up', () => {
    const u = upcoming('2026-11-24', 3)
    expect(u.holidays.map(h => h.date)).toEqual(['2026-11-26', '2026-11-27'])
    expect(u.events).toEqual([])
    expect(upcoming('2026-12-03', 1).events.map(e => e.kind)).toEqual(['NFP'])
  })
})

describe('newsDayBreakdown', () => {
  it('splits P&L into news days and normal days by trading day', () => {
    const rows = newsDayBreakdown([
      { date: '2026-11-10', time: '09:35:00', net_pnl: -200 },  // CPI day
      { date: '2026-11-09', time: '19:00:00', net_pnl: 50 },    // Mon 7 PM = Tuesday's session (CPI)
      { date: '2026-11-11', time: '10:00:00', net_pnl: 100 },   // normal
      { date: '2026-11-12', time: '10:00:00', net_pnl: null },  // open
      { date: '2026-08-03', time: '10:00:00', net_pnl: 999 },   // before the covered window
    ])
    expect(rows.map(r => [r.label, r.count, r.netPnl])).toEqual([
      ['CPI day', 2, -150],
      ['Normal day', 1, 100],
    ])
  })
})
