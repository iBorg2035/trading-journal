import { describe, it, expect } from 'vitest'
import { marketClock, fmt12 } from '@/lib/sessionClock'

// ET wall time → Date. Every date here is in EST (UTC−5): DST ended Nov 1, 2026.
const et = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00-05:00`)

describe('marketClock', () => {
  it('names the session and when it ends', () => {
    expect(marketClock(et('2026-12-02', '10:00'))).toMatchObject({ open: true, title: 'NY AM', until: '12:00 PM ET', blocked: false, next: null })
    expect(marketClock(et('2026-12-02', '03:15'))).toMatchObject({ title: 'London', until: '7:00 AM ET' })
    expect(marketClock(et('2026-12-02', '15:00'))).toMatchObject({ title: 'NY PM', until: '5:00 PM ET' })
    expect(marketClock(et('2026-12-02', '23:30'))).toMatchObject({ title: 'Asia', until: '3:00 AM ET' })
  })

  it('marks a session you do not trade and names your next one', () => {
    expect(marketClock(et('2026-12-02', '21:00'), ['asia'])).toMatchObject({ open: true, title: 'Asia', blocked: true, next: 'London at 3:00 AM ET' })
    expect(marketClock(et('2026-12-02', '07:30'), ['ny_pre', 'ny_am'])).toMatchObject({ blocked: true, next: 'NY Lunch at 12:00 PM ET' })
  })

  it("follows London's open through the clock changes", () => {
    const edt = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00-04:00`)
    // New York changes on Sunday March 14, 2027, London two weeks later.
    expect(marketClock(et('2027-03-11', '23:30'))).toMatchObject({ title: 'Asia', until: '3:00 AM ET' })
    expect(marketClock(et('2027-03-12', '15:00'), ['ny_pm', 'asia'])).toMatchObject({ title: 'NY PM', next: 'London at 4:00 AM ET' }) // Friday: the next one is Monday's
    expect(marketClock(edt('2027-03-14', '18:30'))).toMatchObject({ title: 'Asia', until: '4:00 AM ET' })
    expect(marketClock(edt('2027-03-15', '03:30'), ['asia'])).toMatchObject({ title: 'Asia', until: '4:00 AM ET', next: 'London at 4:00 AM ET' })
    expect(marketClock(edt('2027-03-15', '04:00'))).toMatchObject({ title: 'London', until: '7:00 AM ET' })
    expect(marketClock(edt('2027-03-24', '16:00'), ['ny_pm', 'asia'])).toMatchObject({ next: 'London at 4:00 AM ET' })
    expect(marketClock(edt('2027-03-25', '16:00'), ['ny_pm', 'asia'])).toMatchObject({ next: 'London at 3:00 AM ET' }) // past Good Friday
    expect(marketClock(edt('2027-03-29', '03:00'))).toMatchObject({ title: 'London' })
  })

  it('knows the daily break and the weekend', () => {
    expect(marketClock(et('2026-12-02', '17:30'))).toMatchObject({ open: false, title: 'Daily break', next: 'Opens 6:00 PM ET' })
    expect(marketClock(et('2026-12-04', '17:05'))).toMatchObject({ open: false, title: 'Market closed', next: 'Opens Sun 6:00 PM ET' })
    expect(marketClock(et('2026-12-05', '12:00'))).toMatchObject({ open: false, next: 'Opens Sun 6:00 PM ET' })
    expect(marketClock(et('2026-12-06', '17:59'))).toMatchObject({ open: false, next: 'Opens 6:00 PM ET' })
    expect(marketClock(et('2026-12-06', '18:00'))).toMatchObject({ open: true, title: 'Asia' })
  })

  it('follows holiday early closes and closures', () => {
    // Thanksgiving: closes 1:00 PM, reopens 6:00 PM the same day.
    expect(marketClock(et('2026-11-26', '12:30'))).toMatchObject({ open: true, title: 'NY Lunch', until: '1:00 PM ET', earlyClose: true })
    expect(marketClock(et('2026-11-26', '14:00'))).toMatchObject({ open: false, title: 'Thanksgiving Day', next: 'Opens 6:00 PM ET Thu Nov 26' })
    expect(marketClock(et('2026-11-26', '19:00'))).toMatchObject({ open: true, title: 'Asia' })
    // Christmas: closed from the Dec 24 early close through Sunday 6 PM, under the name
    // of the day it is.
    expect(marketClock(et('2026-12-24', '14:00'))).toMatchObject({ open: false, title: 'Christmas Eve' })
    expect(marketClock(et('2026-12-24', '19:00'))).toMatchObject({ open: false, title: 'Christmas Day' })
    expect(marketClock(et('2026-12-25', '10:00'))).toMatchObject({ open: false, title: 'Christmas Day', next: 'Opens 6:00 PM ET Sun Dec 27' })
    expect(marketClock(et('2026-12-25', '20:00'))).toMatchObject({ open: false, title: 'Christmas Day' })
    expect(marketClock(et('2026-12-26', '12:00'))).toMatchObject({ open: false, title: 'Market closed', next: 'Opens 6:00 PM ET Sun Dec 27' })
    expect(marketClock(et('2026-12-27', '17:59'))).toMatchObject({ open: false, title: 'Market closed' })
    expect(marketClock(et('2026-12-27', '18:00'))).toMatchObject({ open: true, title: 'Asia' })
    // New Year's Day is closed outright: from 5 PM the day before.
    expect(marketClock(et('2026-12-31', '19:00'))).toMatchObject({ open: false, title: "New Year's Day", next: 'Opens 6:00 PM ET Sun Jan 3' })
    expect(marketClock(et('2026-12-31', '16:00'))).toMatchObject({ open: true, title: 'NY PM' })
  })

  it('knows holidays in later years (worked out from CME rules)', () => {
    // Good Friday 2027 (EDT): closed from 5 PM Thursday until Sunday 6 PM.
    expect(marketClock(new Date('2027-03-25T17:30:00-04:00'))).toMatchObject({ open: false, title: 'Good Friday', next: 'Opens 6:00 PM ET Sun Mar 28' })
    expect(marketClock(new Date('2027-03-28T18:00:00-04:00'))).toMatchObject({ open: true, title: 'Asia' })
    // Christmas 2027 falls on a Saturday: observed Friday Dec 24, no Christmas Eve half-day on Thursday.
    expect(marketClock(et('2027-12-23', '15:00'))).toMatchObject({ open: true, title: 'NY PM', earlyClose: false })
    expect(marketClock(et('2027-12-24', '10:00'))).toMatchObject({ open: false, title: 'Christmas Day (observed)', next: 'Opens 6:00 PM ET Sun Dec 26' })
    // Christmas 2028 is a Monday: the market stays shut on Sunday evening because of it.
    expect(marketClock(et('2028-12-24', '12:00'))).toMatchObject({ open: false, title: 'Market closed' })
    expect(marketClock(et('2028-12-24', '19:00'))).toMatchObject({ open: false, title: 'Christmas Day' })
    // Thanksgiving 2027: 1:00 PM halt on Thursday.
    expect(marketClock(et('2027-11-25', '12:30'))).toMatchObject({ open: true, until: '1:00 PM ET', earlyClose: true })
  })

  it('formats 12-hour times', () => {
    expect(['00:00', '02:00', '09:15', '12:00', '13:15', '18:00'].map(fmt12))
      .toEqual(['12:00 AM', '2:00 AM', '9:15 AM', '12:00 PM', '1:15 PM', '6:00 PM'])
  })
})
