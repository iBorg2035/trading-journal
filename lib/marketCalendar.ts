// Market calendar: CME equity-futures holidays/early closes and the high-impact US
// releases (FOMC, CPI, NFP). Static data — EXTEND IT as new schedules are published:
//   • Holidays: CME Group holiday calendar (2026 list as SyncFutures shows it).
//   • Events: release dates/times from the Fed (FOMC) and BLS (CPI, NFP), checked
//     against TradingView's economic calendar on 2026-11-24. Covers Sep–Dec 2026.
// All dates are ET calendar dates; times are ET, 24-hour.

import { summarize, type BreakdownRow } from './breakdown'
import { shiftDateISO, tradingDate } from './risk'

export interface MarketHoliday {
  date: string
  name: string
  close: string | null   // early close time (ET); null = closed all day
  reopen: string         // when the next session opens, ET
}

export const MARKET_HOLIDAYS: MarketHoliday[] = [
  { date: '2026-01-19', name: 'Martin Luther King Jr. Day', close: '13:00', reopen: '6:00 PM ET Mon Jan 19' },
  { date: '2026-02-16', name: 'Presidents Day', close: '13:00', reopen: '6:00 PM ET Mon Feb 16' },
  { date: '2026-04-03', name: 'Good Friday', close: '09:15', reopen: '6:00 PM ET Sun Apr 5' },
  { date: '2026-05-25', name: 'Memorial Day', close: '13:00', reopen: '6:00 PM ET Mon May 25' },
  { date: '2026-06-19', name: 'Juneteenth', close: '13:00', reopen: '6:00 PM ET Sun Jun 21' },
  { date: '2026-07-03', name: 'Independence Day (observed)', close: '13:00', reopen: '6:00 PM ET Sun Jul 5' },
  { date: '2026-09-07', name: 'Labor Day', close: '13:00', reopen: '6:00 PM ET Mon Sep 7' },
  { date: '2026-11-26', name: 'Thanksgiving Day', close: '13:00', reopen: '6:00 PM ET Thu Nov 26' },
  { date: '2026-11-27', name: 'Day after Thanksgiving', close: '13:15', reopen: '6:00 PM ET Sun Nov 29' },
  { date: '2026-12-24', name: 'Christmas Eve', close: '13:15', reopen: '6:00 PM ET Sun Dec 27' },
  { date: '2026-12-25', name: 'Christmas Day', close: null, reopen: '6:00 PM ET Sun Dec 27' },
  { date: '2027-01-01', name: "New Year's Day", close: null, reopen: '6:00 PM ET Sun Jan 3' },
]

export type EventKind = 'FOMC' | 'CPI' | 'NFP'

export interface MarketEvent {
  date: string
  time: string           // ET
  kind: EventKind
  name: string
}

export const EVENT_LABEL: Record<EventKind, string> = {
  FOMC: 'FOMC decision',
  CPI: 'CPI',
  NFP: 'Jobs report (NFP)',
}

export const MARKET_EVENTS: MarketEvent[] = [
  { date: '2026-09-04', time: '08:30', kind: 'NFP', name: 'Jobs report (Aug)' },
  { date: '2026-09-11', time: '08:30', kind: 'CPI', name: 'CPI (Aug)' },
  { date: '2026-09-16', time: '14:00', kind: 'FOMC', name: 'FOMC rate decision' },
  { date: '2026-10-02', time: '08:30', kind: 'NFP', name: 'Jobs report (Sep)' },
  { date: '2026-10-14', time: '08:30', kind: 'CPI', name: 'CPI (Sep)' },
  { date: '2026-10-28', time: '14:00', kind: 'FOMC', name: 'FOMC rate decision' },
  { date: '2026-11-06', time: '08:30', kind: 'NFP', name: 'Jobs report (Oct)' },
  { date: '2026-11-10', time: '08:30', kind: 'CPI', name: 'CPI (Oct)' },
  { date: '2026-12-04', time: '08:30', kind: 'NFP', name: 'Jobs report (Nov)' },
  { date: '2026-12-09', time: '14:00', kind: 'FOMC', name: 'FOMC rate decision' },
  { date: '2026-12-10', time: '08:30', kind: 'CPI', name: 'CPI (Nov)' },
]

// First and last dates the event list covers — outside it a day can't be called "normal".
export const EVENTS_FROM = '2026-09-01'
export const EVENTS_TO = '2026-12-24'

const holidayByDate = new Map(MARKET_HOLIDAYS.map(h => [h.date, h]))
const eventsByDate = new Map<string, MarketEvent[]>()
for (const e of MARKET_EVENTS) eventsByDate.set(e.date, [...(eventsByDate.get(e.date) ?? []), e])

export const holidayOn = (date: string) => holidayByDate.get(date) ?? null
export const eventsOn = (date: string) => eventsByDate.get(date) ?? []

// "13:15" → "1:15 PM ET"
export function etTimeLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'} ET`
}

export function holidayText(h: MarketHoliday): string {
  return h.close ? `closes early at ${etTimeLabel(h.close)}` : 'closed all day'
}

// Holidays and events from `today` through `days` calendar days ahead (inclusive).
export function upcoming(today: string, days: number): { holidays: MarketHoliday[]; events: MarketEvent[] } {
  const last = shiftDateISO(today, days)
  return {
    holidays: MARKET_HOLIDAYS.filter(h => h.date >= today && h.date <= last),
    events: MARKET_EVENTS.filter(e => e.date >= today && e.date <= last),
  }
}

// P&L on news days vs normal days, by trading day (a Sunday-evening trade belongs to
// Monday's session — and Monday's 8:30 release). Days outside the covered window are
// left out, so a missing schedule never inflates "Normal day".
export function newsDayBreakdown<T extends { date: string; time: string | null; net_pnl: number | null }>(trades: T[]): BreakdownRow[] {
  const groups = new Map<string, number[]>()
  for (const t of trades) {
    if (t.net_pnl == null) continue
    const day = tradingDate(t.date, t.time)
    if (day < EVENTS_FROM || day > EVENTS_TO) continue
    const kinds = [...new Set(eventsOn(day).map(e => e.kind))]
    const key = kinds.length ? kinds.join(' + ') : 'normal'
    groups.set(key, [...(groups.get(key) ?? []), t.net_pnl])
  }
  const order = (k: string) => (k === 'normal' ? 1 : 0)
  return [...groups.entries()]
    .sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]))
    .map(([key, pnls]) => ({
      key,
      label: key === 'normal' ? 'Normal day' : `${key.split(' + ').map(k => EVENT_LABEL[k as EventKind]).join(' + ')} day`,
      ...summarize(pnls),
    }))
}
