import { describe, it, expect } from 'vitest'
import {
  etTimeLabel, holidayOn, holidaysForYear, holidaysBetween, holidayText, holidaySentence, eventsOn, newsEventsOn, isCovered, upcoming,
  newsDayBreakdown, buildCalendar, mergeWindows, coverageText, newsOnly, STATIC_CALENDAR, STATIC_EVENTS,
  SCHEDULED_EVENTS, SCHEDULED_TO, newsAhead, scheduleEnding,
  type EventRow, type SyncRow,
} from '@/lib/marketCalendar'

// CME's published 2026 equity-futures schedule (the hand-entered list the rules replaced).
const CME_2026 = [
  ['2026-01-19', 'Martin Luther King Jr. Day', '13:00', '6:00 PM ET Mon Jan 19'],
  ['2026-02-16', 'Presidents Day', '13:00', '6:00 PM ET Mon Feb 16'],
  ['2026-04-03', 'Good Friday', '09:15', '6:00 PM ET Sun Apr 5'],
  ['2026-05-25', 'Memorial Day', '13:00', '6:00 PM ET Mon May 25'],
  ['2026-06-19', 'Juneteenth', '13:00', '6:00 PM ET Sun Jun 21'],
  ['2026-07-03', 'Independence Day (observed)', '13:00', '6:00 PM ET Sun Jul 5'],
  ['2026-09-07', 'Labor Day', '13:00', '6:00 PM ET Mon Sep 7'],
  ['2026-11-26', 'Thanksgiving Day', '13:00', '6:00 PM ET Thu Nov 26'],
  ['2026-11-27', 'Day after Thanksgiving', '13:15', '6:00 PM ET Sun Nov 29'],
  ['2026-12-24', 'Christmas Eve', '13:15', '6:00 PM ET Sun Dec 27'],
  ['2026-12-25', 'Christmas Day', null, '6:00 PM ET Sun Dec 27'],
  ['2027-01-01', "New Year's Day", null, '6:00 PM ET Sun Jan 3'],
]

describe('holidays from CME rules', () => {
  it("reproduce CME's 2026 schedule exactly", () => {
    expect(holidaysBetween('2026-01-02', '2027-01-01').map(h => [h.date, h.name, h.close, h.reopen])).toEqual(CME_2026)
    expect(holidayOn('2026-01-01')).toMatchObject({ name: "New Year's Day", close: null })
  })

  it('work out later years: weekend shifts, Easter, midweek July 4', () => {
    const y2027 = holidaysForYear(2027).map(h => [h.date, h.name, h.close])
    expect(y2027).toEqual([
      ['2027-01-01', "New Year's Day", null],
      ['2027-01-18', 'Martin Luther King Jr. Day', '13:00'],
      ['2027-02-15', 'Presidents Day', '13:00'],
      ['2027-03-26', 'Good Friday', null],                      // Easter 2027 is Mar 28
      ['2027-05-31', 'Memorial Day', '13:00'],
      ['2027-06-18', 'Juneteenth (observed)', '13:00'],          // Jun 19 is a Saturday
      ['2027-07-05', 'Independence Day (observed)', '13:00'],    // Jul 4 is a Sunday: no Jul 3 half-day
      ['2027-09-06', 'Labor Day', '13:00'],
      ['2027-11-25', 'Thanksgiving Day', '13:00'],
      ['2027-11-26', 'Day after Thanksgiving', '13:15'],
      ['2027-12-24', 'Christmas Day (observed)', null],          // Dec 25 is a Saturday: no Christmas Eve half-day
    ])
    expect(holidayOn('2027-03-26')?.reopen).toBe('6:00 PM ET Sun Mar 28')
    expect(holidayOn('2027-12-24')?.reopen).toBe('6:00 PM ET Sun Dec 26')
    // 2028: New Year's Day on a Saturday isn't moved to Friday Dec 31.
    expect(holidaysBetween('2027-12-25', '2028-01-05')).toEqual([])
    // 2028: Jul 4 on a Tuesday → Monday Jul 3 half-day; Christmas on a Monday → no Eve half-day (Sunday).
    expect(holidayOn('2028-07-03')).toMatchObject({ name: 'Day before Independence Day', close: '13:15', reopen: '6:00 PM ET Mon Jul 3' })
    expect(holidayOn('2028-07-04')).toMatchObject({ close: '13:00', reopen: '6:00 PM ET Tue Jul 4' })
    expect(holidayOn('2028-12-25')).toMatchObject({ name: 'Christmas Day', close: null, reopen: '6:00 PM ET Mon Dec 25' })
    // 2033: New Year's Day on a Saturday again; 2034: on a Sunday → observed Monday.
    expect(holidayOn('2034-01-02')).toMatchObject({ name: "New Year's Day (observed)", close: null, reopen: '6:00 PM ET Mon Jan 2' })
    // Easter: 2025 Apr 20, 2030 Apr 21, 2038 Apr 25 (latest possible is Apr 25).
    expect(['2025', '2030', '2038'].map(y => holidaysForYear(Number(y)).find(h => h.name === 'Good Friday')?.date))
      .toEqual(['2025-04-18', '2030-04-19', '2038-04-23'])
  })

  it('look days up and describe them', () => {
    expect(holidayOn('2026-11-26')?.close).toBe('13:00')
    expect(holidayText(holidayOn('2026-11-27')!)).toBe('closes early at 1:15 PM ET')
    expect(holidayText(holidayOn('2026-12-25')!)).toBe('closed all day')
    expect(holidayOn('2026-11-24')).toBeNull()
    expect(holidaySentence(holidayOn('2026-12-24')!)).toBe('CME equity futures close early at 1:15 PM ET, reopening 6:00 PM ET Sun Dec 27')
    expect(holidaySentence(holidayOn('2026-12-25')!)).toBe('CME equity futures are closed all day, reopening 6:00 PM ET Sun Dec 27')
  })
})

describe('market calendar', () => {
  it('ships a hand-entered fallback that is sorted, unique and well-formed', () => {
    const keys = STATIC_EVENTS.map(e => `${e.date} ${e.time} ${e.kind}`)
    expect([...keys].sort()).toEqual(keys)
    expect(new Set(keys).size).toBe(keys.length)
    for (const e of STATIC_EVENTS) expect(e.time).toMatch(/^\d{2}:\d{2}$/)
    expect(eventsOn(STATIC_CALENDAR, '2026-12-09').map(e => e.kind)).toEqual(['FOMC'])
  })

  it('formats ET times', () => {
    expect(etTimeLabel('08:30')).toBe('8:30 AM ET')
    expect(etTimeLabel('13:00')).toBe('1:00 PM ET')
    expect(etTimeLabel('00:05')).toBe('12:05 AM ET')
  })

  it('finds what is coming up', () => {
    const u = upcoming(STATIC_CALENDAR, '2026-11-24', 3)
    expect(u.holidays.map(h => h.date)).toEqual(['2026-11-26', '2026-11-27'])
    expect(u.events).toEqual([])
    expect(upcoming(STATIC_CALENDAR, '2026-12-03', 1).events.map(e => e.kind)).toEqual(['NFP'])
    // Holidays never run out.
    expect(upcoming(STATIC_CALENDAR, '2027-11-23', 3).holidays.map(h => h.date)).toEqual(['2027-11-25', '2027-11-26'])
  })

  it('merges coverage windows, bridging weekends only', () => {
    expect(mergeWindows([['2026-12-07', '2026-12-11'], ['2026-11-29', '2026-12-04']])).toEqual([['2026-11-29', '2026-12-11']]) // Fri → Mon
    expect(mergeWindows([['2026-12-01', '2026-12-02'], ['2026-12-04', '2026-12-05']])).toEqual([['2026-12-01', '2026-12-02'], ['2026-12-04', '2026-12-05']])
    expect(mergeWindows([['2026-12-01', '2026-12-10'], ['2026-12-03', '2026-12-05'], ['2026-12-09', '2026-12-01']])).toEqual([['2026-12-01', '2026-12-10']])
  })
})

describe('buildCalendar', () => {
  const sync = (source: string, from: string, to: string, ran_at = '2026-12-02T11:05:00Z'): SyncRow => ({ source, covered_from: from, covered_to: to, ran_at })
  const row = (source: string, date: string, kind: string, name: string, time: string | null = '08:30'): EventRow => ({ source, date, time, kind, name })

  it('prefers the weekly feed, then the hand-entered list, then the Fed', () => {
    const cal = buildCalendar([
      row('static', '2026-12-04', 'NFP', 'Jobs report (Nov)'),
      row('static', '2026-12-10', 'CPI', 'CPI (Nov)'),
      row('forexfactory', '2026-12-04', 'NFP', 'Jobs report (NFP)'),
      row('forexfactory', '2026-12-03', 'OTHER', 'ISM Services PMI', '10:00'),
      row('fed', '2026-12-09', 'FOMC', 'FOMC rate decision', '14:00'),   // inside the hand-entered window: skipped
      row('static', '2026-12-09', 'FOMC', 'FOMC rate decision', '14:00'),
      row('fed', '2027-01-27', 'FOMC', 'FOMC rate decision', '14:00'),   // ahead of every window: kept
      row('fed', '2027-01-27', 'FOMC', 'FOMC rate decision', '14:00'),   // duplicates collapse
      row('mystery', '2026-12-11', 'CPI', 'CPI'),                        // unknown source
      row('forexfactory', '2026-12-11', 'BOGUS', 'x'),                   // unknown kind
    ], [
      sync('static', '2026-09-01', '2026-12-24', '2026-12-02T10:00:00Z'),
      sync('forexfactory', '2026-11-29', '2026-12-05', '2026-12-02T11:05:00Z'),
      sync('forexfactory', '2026-11-22', '2026-11-28', '2026-11-25T23:05:00Z'),
      sync('fed', '2021-01-01', '2027-12-31'),
    ])
    expect(cal.events.filter(e => !SCHEDULED_EVENTS.some(x => x.date === e.date)).map(e => [e.date, e.kind, e.name])).toEqual([
      ['2026-12-03', 'OTHER', 'ISM Services PMI'],
      ['2026-12-04', 'NFP', 'Jobs report (NFP)'],
      ['2026-12-09', 'FOMC', 'FOMC rate decision'],
      ['2026-12-10', 'CPI', 'CPI (Nov)'],
      ['2027-01-27', 'FOMC', 'FOMC rate decision'],
    ])
    // The Fed's dates mark meetings ahead but don't make a day "covered" (CPI/NFP unknown there).
    expect(cal.covered).toEqual([['2026-09-01', '2026-12-24']])
    expect(isCovered(cal, '2027-01-27')).toBe(false)
    expect(cal.syncedAt).toBe('2026-12-02T11:05:00Z')
    expect(newsEventsOn(cal, '2026-12-03')).toEqual([])
    expect(newsOnly(cal).events.some(e => e.kind === 'OTHER')).toBe(false)
    expect(coverageText(cal)).toBe('2026-09-01 to 2026-12-24')
  })

  it('extends coverage week by week and reports gaps', () => {
    const cal = buildCalendar([], [
      sync('static', '2026-09-01', '2026-12-24'),
      sync('forexfactory', '2026-12-20', '2026-12-26'),
      sync('forexfactory', '2027-01-10', '2027-01-16'),
    ])
    expect(cal.covered).toEqual([['2026-09-01', '2026-12-26'], ['2027-01-10', '2027-01-16']])
    expect(coverageText(cal)).toBe('2026-09-01 to 2027-01-16 (with gaps)')
    expect(cal.syncedAt).toBe('2026-12-02T11:05:00Z')
    expect(coverageText(buildCalendar([], []))).toBe('no dates yet')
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
    ], STATIC_CALENDAR)
    expect(rows.map(r => [r.label, r.count, r.netPnl])).toEqual([
      ['CPI day', 2, -150],
      ['Normal day', 1, 100],
    ])
  })

  it('counts only FOMC / CPI / NFP as news, and only covered days', () => {
    const cal = buildCalendar([
      { source: 'forexfactory', date: '2027-01-06', time: '10:00', kind: 'OTHER', name: 'ISM Services PMI' },
      { source: 'forexfactory', date: '2027-01-08', time: '08:30', kind: 'NFP', name: 'Jobs report (NFP)' },
      { source: 'fed', date: '2027-01-27', time: '14:00', kind: 'FOMC', name: 'FOMC rate decision' },
    ], [{ source: 'forexfactory', covered_from: '2027-01-03', covered_to: '2027-01-09', ran_at: '2027-01-04T11:05:00Z' }])
    const rows = newsDayBreakdown([
      { date: '2027-01-06', time: '10:05:00', net_pnl: 40 },  // ISM: not a news day here → normal
      { date: '2027-01-08', time: '08:35:00', net_pnl: -80 }, // NFP
      { date: '2027-01-27', time: '14:05:00', net_pnl: 500 }, // FOMC, but the week isn't covered → left out
    ], cal)
    expect(rows.map(r => [r.label, r.count, r.netPnl])).toEqual([
      ['Jobs report (NFP) day', 1, -80],
      ['Normal day', 1, 40],
    ])
  })
})

describe('jobs report and CPI, a year ahead', () => {
  const sync = (from: string, to: string): SyncRow => ({ source: 'forexfactory', covered_from: from, covered_to: to, ran_at: '2026-12-27T11:05:00Z' })
  const fomc: EventRow = { source: 'fed', date: '2027-01-27', time: '14:00', kind: 'FOMC', name: 'FOMC rate decision' }
  const cal = buildCalendar([fomc], [sync('2026-12-27', '2027-01-01')])
  const show = (events: { date: string; kind: string }[]) => events.map(e => `${e.date} ${e.kind}`)

  it('has one of each every month, on days the market trades', () => {
    for (const kind of ['NFP', 'CPI']) {
      const of = SCHEDULED_EVENTS.filter(e => e.kind === kind)
      expect(of.map(e => e.date.slice(0, 7))).toEqual(Array.from({ length: 12 }, (_, m) => `2027-${String(m + 1).padStart(2, '0')}`))
      for (const e of of) {
        expect([1, 2, 3, 4, 5]).toContain(new Date(`${e.date}T00:00:00Z`).getUTCDay())
        expect([e.date, holidayOn(e.date)]).toEqual([e.date, null])
      }
    }
    // The jobs report comes out on a Friday.
    expect(SCHEDULED_EVENTS.filter(e => e.kind === 'NFP').every(e => new Date(`${e.date}T00:00:00Z`).getUTCDay() === 5)).toBe(true)
    expect(SCHEDULED_EVENTS.slice(0, 3).map(e => [e.date, e.time, e.name])).toEqual([
      ['2027-01-08', '08:30', 'Jobs report (Dec)'], ['2027-01-13', '08:30', 'CPI (Dec)'], ['2027-02-05', '08:30', 'Jobs report (Jan)']])
    expect(SCHEDULED_EVENTS.every(e => e.date <= SCHEDULED_TO)).toBe(true)
  })

  it('gives way to the weekly feed, which knows about late changes', () => {
    const moved: EventRow = { source: 'forexfactory', date: '2027-01-07', time: '10:00', kind: 'NFP', name: 'Jobs report (NFP)' }
    const c = buildCalendar([moved, fomc], [sync('2026-12-27', '2027-01-01'), sync('2027-01-03', '2027-01-08')])
    expect(show(c.events).slice(0, 3)).toEqual(['2027-01-07 NFP', '2027-01-13 CPI', '2027-01-27 FOMC'])
  })

  it("doesn't count those days as known for Analytics", () => {
    expect(isCovered(cal, '2027-01-08')).toBe(false)
    expect(coverageText(cal)).toBe('2026-12-27 to 2027-01-01')
    expect(newsDayBreakdown([{ date: '2027-01-08', time: '09:00', net_pnl: 100 }], cal)).toEqual([])
  })

  it('warns from exactly two weeks before until the day-before banner takes over', () => {
    expect(show(newsAhead(cal, '2026-12-24'))).toEqual([])
    expect(show(newsAhead(cal, '2026-12-25'))).toEqual(['2027-01-08 NFP'])
    expect(show(newsAhead(cal, '2026-12-30'))).toEqual(['2027-01-08 NFP', '2027-01-13 CPI'])
    expect(show(newsAhead(cal, '2027-01-06'))).toEqual(['2027-01-08 NFP', '2027-01-13 CPI'])
    expect(show(newsAhead(cal, '2027-01-07'))).toEqual(['2027-01-13 CPI']) // tomorrow's is in the other banner
    expect(show(upcoming(cal, '2027-01-07', 1).events)).toEqual(['2027-01-08 NFP'])
    expect(show(newsAhead(cal, '2027-01-13'))).toEqual(['2027-01-27 FOMC'])
  })

  it('stays hidden once dismissed, until a later one comes into range', () => {
    expect(newsAhead(cal, '2026-12-28', '2027-01-08')).toEqual([])
    expect(show(newsAhead(cal, '2026-12-30', '2027-01-08'))).toEqual(['2027-01-08 NFP', '2027-01-13 CPI'])
    expect(newsAhead(cal, '2027-01-07', '2027-01-13')).toEqual([])
    expect(show(newsAhead(cal, '2026-12-28', ''))).toEqual(['2027-01-08 NFP'])
  })

  it('leaves other releases to the day-before banner', () => {
    const c = buildCalendar([{ source: 'forexfactory', date: '2026-12-30', time: '14:00', kind: 'OTHER', name: 'FOMC Meeting Minutes' }], [sync('2026-12-27', '2027-01-01')])
    expect(show(newsAhead(c, '2026-12-27'))).toEqual(['2027-01-08 NFP'])
  })

  it('says three weeks early that the next year is needed', () => {
    expect(scheduleEnding('2027-12-10')).toBe(false)
    expect(scheduleEnding('2027-12-11')).toBe(true)
  })
})
