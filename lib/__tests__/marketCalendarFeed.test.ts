import { describe, it, expect } from 'vitest'
import { parseForexFactory, parseFomcCalendar, classify, etDateTime } from '@/supabase/functions/capture-market-calendar/feed'

const ff = (title: string, date: string, impact = 'High', country = 'USD') => ({ title, country, date, impact, forecast: '', previous: '' })

describe('ForexFactory weekly feed', () => {
  it('keeps high-impact US releases, merges each report into one event, and covers the whole feed week', () => {
    const r = parseForexFactory([
      ff('Bank Holiday', '2026-11-29T19:00:00-05:00', 'Holiday', 'JPY'), // Sunday: starts the window
      ff('Fed Chair Speaks', '2026-12-01T00:00:00-05:00'),                // "tentative": no time
      ff('ADP Non-Farm Employment Change', '2026-12-02T08:15:00-05:00'),  // not the jobs report
      ff('CPI y/y', '2026-12-02T05:00:00-05:00', 'High', 'EUR'),          // not US
      ff('Crude Oil Inventories', '2026-12-02T10:30:00-05:00', 'Medium'),
      ff('Core Retail Sales m/m', '2026-12-03T08:30:00-05:00'),
      ff('Retail Sales m/m', '2026-12-03T08:30:00-05:00'),
      ff('Unemployment Claims', '2026-12-03T08:30:00-05:00'),
      ff('ISM Services PMI', '2026-12-03T10:00:00-05:00'),
      ff('Average Hourly Earnings m/m', '2026-12-04T08:30:00-05:00'),
      ff('Non-Farm Employment Change', '2026-12-04T08:30:00-05:00'),
      ff('Unemployment Rate', '2026-12-04T08:30:00-05:00'),
      ff('Trade Balance', '2026-12-05T08:30:00-05:00', 'Low'),           // Saturday: ends the window
    ])
    expect([r.from, r.to]).toEqual(['2026-11-29', '2026-12-05'])
    expect(r.events.map(e => [e.date, e.time, e.kind, e.name])).toEqual([
      ['2026-12-01', null, 'OTHER', 'Fed Chair Speaks'],
      ['2026-12-02', '08:15', 'OTHER', 'ADP Non-Farm Employment Change'],
      ['2026-12-03', '08:30', 'OTHER', 'Retail Sales'],
      ['2026-12-03', '08:30', 'OTHER', 'Unemployment Claims'],
      ['2026-12-03', '10:00', 'OTHER', 'ISM Services PMI'],
      ['2026-12-04', '08:30', 'NFP', 'Jobs report (NFP)'],
    ])
  })

  it('recognises CPI and the FOMC decision (earliest line wins)', () => {
    const r = parseForexFactory([
      ff('Core CPI m/m', '2026-12-10T08:30:00-05:00'),
      ff('CPI m/m', '2026-12-10T08:30:00-05:00'),
      ff('CPI y/y', '2026-12-10T08:30:00-05:00'),
      ff('FOMC Press Conference', '2026-12-09T14:30:00-05:00'),
      ff('Federal Funds Rate', '2026-12-09T14:00:00-05:00'),
      ff('FOMC Statement', '2026-12-09T14:00:00-05:00'),
      ff('FOMC Economic Projections', '2026-12-09T14:00:00-05:00'),
      ff('FOMC Meeting Minutes', '2026-12-08T14:00:00-05:00'),
    ])
    expect(r.events.map(e => [e.date, e.time, e.kind, e.name])).toEqual([
      ['2026-12-08', '14:00', 'OTHER', 'FOMC Meeting Minutes'],
      ['2026-12-09', '14:00', 'FOMC', 'FOMC rate decision'],
      ['2026-12-10', '08:30', 'CPI', 'CPI'],
    ])
  })

  it('reads any ISO offset as US-Eastern time, DST included', () => {
    expect(etDateTime('2026-12-04T13:30:00Z')).toEqual({ date: '2026-12-04', time: '08:30' })
    expect(etDateTime('2026-07-02T08:30:00-04:00')).toEqual({ date: '2026-07-02', time: '08:30' })
    expect(etDateTime('2026-12-05T02:00:00+00:00')).toEqual({ date: '2026-12-04', time: '21:00' })
    expect(etDateTime('soon')).toBeNull()
  })

  it('classifies titles', () => {
    expect(classify('Prelim GDP q/q')).toEqual({ kind: 'OTHER', name: 'Prelim GDP' })
    expect(classify('Core PCE Price Index m/m')).toEqual({ kind: 'OTHER', name: 'PCE Price Index' })
    expect(classify('Nonfarm Payrolls').kind).toBe('NFP')
  })

  it('refuses a feed it cannot read rather than wiping the week', () => {
    expect(() => parseForexFactory({ error: 'rate limited' })).toThrow(/not a list/)
    expect(() => parseForexFactory([])).toThrow(/no dated events/)
    // A quiet week is fine: no US high-impact releases, but the week is covered.
    expect(parseForexFactory([ff('GDP q/q', '2026-12-03T05:00:00-05:00', 'High', 'EUR')])).toEqual({ events: [], from: '2026-12-03', to: '2026-12-03' })
  })
})

describe('Fed FOMC calendar page', () => {
  // Same markup as federalreserve.gov/monetarypolicy/fomccalendars.htm.
  const panel = (year: number, rows: [string, string][]) =>
    `<div class="panel-heading"><h4><a id="${year}">${year} FOMC Meetings</a></h4></div>` +
    rows.map(([m, d]) => `
      <div class="row fomc-meeting" ">
        <div class="fomc-meeting--shaded fomc-meeting__month col-xs-5 col-sm-3 col-md-2"><strong>${m}</strong></div>
        <div class="fomc-meeting__date col-xs-4 col-sm-9 col-md-10 col-lg-1">${d}</div>
        <div class="col-xs-12 col-md-4 col-lg-2"><strong>Statement:</strong><br><a href="#">PDF</a></div>
      </div>`).join('')

  it('reads each meeting’s decision day, across month ends, and skips notation votes', () => {
    const r = parseFomcCalendar(
      '<html><body>' +
      panel(2027, [['January', '26-27'], ['March', '16-17*'], ['Apr/May', '30-1']]) +
      panel(2026, [['January', '27-28'], ['August', '22 (notation vote)'], ['October', '6 (unscheduled)'], ['December', '8-9*']]) +
      '</body></html>')
    expect([r.from, r.to]).toEqual(['2026-01-01', '2027-12-31'])
    expect(r.events.map(e => e.date)).toEqual(['2026-01-28', '2026-12-09', '2027-01-27', '2027-03-17', '2027-05-01'])
    expect(r.events.every(e => e.time === '14:00' && e.kind === 'FOMC')).toBe(true)
  })

  it('refuses a page with no meetings', () => {
    expect(() => parseFomcCalendar('<html>Access denied</html>')).toThrow(/No FOMC meetings/)
  })
})
