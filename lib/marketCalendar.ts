// Market calendar: CME equity-futures holidays/early closes and the high-impact US
// releases. All dates are ET calendar dates; times are ET, 24-hour.
//
//   • Holidays are worked out from CME's rules for any year (holidaysForYear), plus
//     HOLIDAY_OVERRIDES for one-off exceptions — they never run out.
//   • Releases come from the market_events table, which the capture-market-calendar
//     Edge Function fills twice a day: every high-impact US release of the current
//     week (ForexFactory's calendar export) and the FOMC meeting dates ahead (the
//     Fed's calendar). Pages load it on the server (lib/marketCalendarLoad) and pass
//     it down as a MarketCalendar. STATIC_CALENDAR — the hand-entered Sep–Dec 2026
//     list the table was seeded with — is the fallback until the migration runs.

import { summarize, type BreakdownRow } from './breakdown'
import { shiftDateISO, tradingDate } from './risk'
import {
  dowOf, HOLIDAY_OVERRIDES, holidaysForYear, holidayOn, holidaysBetween, type MarketHoliday,
} from '@/supabase/functions/market-signals/holidays'

// ---------------------------------------------------------------- holidays

// The rules live with the Edge Function, which needs them too.
export { HOLIDAY_OVERRIDES, holidaysForYear, holidayOn, holidaysBetween, type MarketHoliday }

// ---------------------------------------------------------------- releases

// FOMC / CPI / NFP are the "news days" Analytics splits P&L by; OTHER is every other
// high-impact US release (GDP, PCE, retail sales, Fed chair speeches…), shown in the
// alerts and the upcoming list only.
export type EventKind = 'FOMC' | 'CPI' | 'NFP' | 'OTHER'
export const NEWS_KINDS: EventKind[] = ['FOMC', 'CPI', 'NFP']

export interface MarketEvent {
  date: string
  time: string | null    // ET; null = time not announced
  kind: EventKind
  name: string
}

export interface MarketCalendar {
  events: MarketEvent[]
  covered: [string, string][] // date windows in which every FOMC/CPI/NFP release is listed
  syncedAt: string | null     // last successful automatic update (null: hand-entered list only)
}

export const EVENT_LABEL: Record<EventKind, string> = {
  FOMC: 'FOMC decision',
  CPI: 'CPI',
  NFP: 'Jobs report (NFP)',
  OTHER: 'Other release',
}

// Hand-entered from the Fed (FOMC) and BLS (CPI, NFP) schedules, checked against
// TradingView's economic calendar on 2026-11-24 — the table's seed and the fallback.
export const STATIC_EVENTS: MarketEvent[] = [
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
export const STATIC_COVERED: [string, string][] = [['2026-09-01', '2026-12-24']]
export const STATIC_CALENDAR: MarketCalendar = { events: STATIC_EVENTS, covered: STATIC_COVERED, syncedAt: null }

const KIND_ORDER = (k: EventKind) => (k === 'OTHER' ? 3 : NEWS_KINDS.indexOf(k))
const byTime = (a: MarketEvent, b: MarketEvent) =>
  a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99') || KIND_ORDER(a.kind) - KIND_ORDER(b.kind) || a.name.localeCompare(b.name)

// The first weekday after `date`.
function nextWeekday(date: string): string {
  let d = shiftDateISO(date, 1)
  while (dowOf(d) === 0 || dowOf(d) === 6) d = shiftDateISO(d, 1)
  return d
}

// Overlapping or back-to-back date windows → one window each. Only a weekend between
// two windows still counts as back-to-back: weekly feeds often start on Monday and end
// on Friday, and no trading day falls on a weekend.
export function mergeWindows(windows: [string, string][]): [string, string][] {
  const out: [string, string][] = []
  for (const [a, b] of windows.filter(([a, b]) => a <= b).map(([a, b]) => [a, b] as [string, string]).sort((x, y) => x[0].localeCompare(y[0]))) {
    const last = out[out.length - 1]
    if (last && a <= nextWeekday(last[1])) { if (b > last[1]) last[1] = b } else out.push([a, b])
  }
  return out
}

export interface EventRow { source: string; date: string; time: string | null; kind: string; name: string }
export interface SyncRow { source: string; covered_from: string | null; covered_to: string | null; ran_at: string }

const KINDS = new Set<string>([...NEWS_KINDS, 'OTHER'])
const inWindows = (ws: [string, string][], d: string) => ws.some(([a, b]) => d >= a && d <= b)

// market_events rows + successful market_calendar_syncs rows → the calendar. For
// any date the weekly ForexFactory sync covered, its rows are the truth; otherwise
// the hand-entered rows; otherwise the Fed's FOMC dates (which mark meetings ahead
// but don't make a day count as "covered" — CPI/NFP dates aren't known there).
export function buildCalendar(rows: EventRow[], syncs: SyncRow[]): MarketCalendar {
  const windows = (source: string) => mergeWindows(syncs
    .filter(s => s.source === source && s.covered_from && s.covered_to)
    .map(s => [s.covered_from!, s.covered_to!] as [string, string]))
  const ff = windows('forexfactory'), hand = windows('static')
  const seen = new Set<string>()
  const events: MarketEvent[] = []
  for (const r of rows) {
    if (!KINDS.has(r.kind) || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) continue
    const keep = r.source === 'forexfactory' ? true
      : r.source === 'static' ? !inWindows(ff, r.date)
      : r.source === 'fed' ? !inWindows(ff, r.date) && !inWindows(hand, r.date)
      : false
    // One FOMC / CPI / NFP per day, whatever the sources say.
    const key = r.kind === 'OTHER' ? `${r.date}|${r.name}` : `${r.date}|${r.kind}`
    if (!keep || seen.has(key)) continue
    seen.add(key)
    events.push({ date: r.date, time: r.time ? r.time.slice(0, 5) : null, kind: r.kind as EventKind, name: r.name })
  }
  const synced = syncs.filter(s => s.source === 'forexfactory').map(s => s.ran_at).sort()
  return { events: events.sort(byTime), covered: mergeWindows([...ff, ...hand]), syncedAt: synced[synced.length - 1] ?? null }
}

// What client components need for Analytics: the FOMC/CPI/NFP days (smaller props).
export const newsOnly = (cal: MarketCalendar): MarketCalendar => ({ ...cal, events: cal.events.filter(e => e.kind !== 'OTHER') })

const indexCache = new WeakMap<MarketCalendar, Map<string, MarketEvent[]>>()
function indexOf(cal: MarketCalendar): Map<string, MarketEvent[]> {
  let idx = indexCache.get(cal)
  if (!idx) {
    idx = new Map()
    for (const e of [...cal.events].sort(byTime)) idx.set(e.date, [...(idx.get(e.date) ?? []), e])
    indexCache.set(cal, idx)
  }
  return idx
}

export const eventsOn = (cal: MarketCalendar, date: string): MarketEvent[] => indexOf(cal).get(date) ?? []
export const newsEventsOn = (cal: MarketCalendar, date: string) => eventsOn(cal, date).filter(e => e.kind !== 'OTHER')
export const isCovered = (cal: MarketCalendar, date: string) => inWindows(cal.covered, date)

// "2026-09-01 to 2026-12-05" — what Analytics' news-day split can see.
export function coverageText(cal: MarketCalendar): string {
  if (cal.covered.length === 0) return 'no dates yet'
  const first = cal.covered[0][0], last = cal.covered[cal.covered.length - 1][1]
  return `${first} to ${last}${cal.covered.length > 1 ? ' (with gaps)' : ''}`
}

// "13:15" → "1:15 PM ET"
export function etTimeLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'} ET`
}

export function holidayText(h: MarketHoliday): string {
  return h.close ? `closes early at ${etTimeLabel(h.close)}` : 'closed all day'
}

// "CME equity futures close early at 1:15 PM ET, reopening 6:00 PM ET Sun Dec 27"
export function holidaySentence(h: MarketHoliday): string {
  return `CME equity futures ${h.close ? `close early at ${etTimeLabel(h.close)}` : 'are closed all day'}, reopening ${h.reopen}`
}

// Holidays and releases from `today` through `days` calendar days ahead (inclusive).
export function upcoming(cal: MarketCalendar, today: string, days: number): { holidays: MarketHoliday[]; events: MarketEvent[] } {
  const last = shiftDateISO(today, days)
  return {
    holidays: holidaysBetween(today, last),
    events: cal.events.filter(e => e.date >= today && e.date <= last).sort(byTime),
  }
}

// P&L on news days vs normal days, by trading day (a Sunday-evening trade belongs to
// Monday's session — and Monday's 8:30 release). Days the calendar doesn't cover are
// left out, so a missing schedule never inflates "Normal day".
export function newsDayBreakdown<T extends { date: string; time: string | null; net_pnl: number | null }>(trades: T[], cal: MarketCalendar): BreakdownRow[] {
  const groups = new Map<string, number[]>()
  for (const t of trades) {
    if (t.net_pnl == null) continue
    const day = tradingDate(t.date, t.time)
    if (!isCovered(cal, day)) continue
    const kinds = [...new Set(newsEventsOn(cal, day).map(e => e.kind))].sort((a, b) => KIND_ORDER(a) - KIND_ORDER(b))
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
