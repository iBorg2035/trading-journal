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

// ---------------------------------------------------------------- holidays

export interface MarketHoliday {
  date: string
  name: string
  close: string | null   // early close time (ET); null = closed all day
  reopen: string         // when the next session opens: '6:00 PM ET Sun Dec 27'
  reopenDate: string     // ...that day (sessions open at 18:00 ET)
}

type HolidayBase = Omit<MarketHoliday, 'reopen' | 'reopenDate'>

// One-off exceptions to the rules below, by date (null = no holiday after all).
export const HOLIDAY_OVERRIDES: Record<string, (Partial<HolidayBase> & { name?: string }) | null> = {
  // The jobs report fell on Good Friday: equity futures traded until 8:15 CT.
  '2026-04-03': { close: '09:15' },
}

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const dowOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()

// The nth `dow` (0 = Sunday) of month `m` (1-12); n = -1 for the last one.
function nthWeekday(y: number, m: number, dow: number, n: number): string {
  if (n > 0) {
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay()
    return iso(y, m, 1 + ((dow - first + 7) % 7) + (n - 1) * 7)
  }
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const lastDow = new Date(Date.UTC(y, m - 1, last)).getUTCDay()
  return iso(y, m, last - ((lastDow - dow + 7) % 7))
}

// Easter Sunday, Gregorian calendar (the "anonymous" algorithm).
function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const n = h + l - 7 * m + 114
  return iso(y, Math.floor(n / 31), (n % 31) + 1)
}

// A fixed-date holiday on a weekend is observed on Friday (Saturday) or Monday (Sunday).
function observed(date: string): { date: string; shifted: boolean } {
  const dow = dowOf(date)
  if (dow === 6) return { date: shiftDateISO(date, -1), shifted: true }
  if (dow === 0) return { date: shiftDateISO(date, 1), shifted: true }
  return { date, shifted: false }
}

// CME Globex equity-index futures (ES/NQ): closed on New Year's Day, Good Friday and
// Christmas; on the other exchange holidays they trade with a 1:00 PM ET halt; on
// the half-days (day after Thanksgiving, Christmas Eve, July 3 before a midweek July
// 4) they close at 1:15 PM ET.
function rules(y: number): HolidayBase[] {
  const out: HolidayBase[] = []
  const add = (date: string, name: string, close: string | null) => out.push({ date, name, close })
  const fixed = (md: string, name: string, close: string | null) => {
    const o = observed(`${y}-${md}`)
    add(o.date, o.shifted ? `${name} (observed)` : name, close)
    return o
  }
  // On a Saturday New Year's Day isn't moved to Friday: Dec 31 trades normally.
  if (dowOf(iso(y, 1, 1)) !== 6) fixed('01-01', "New Year's Day", null)
  add(nthWeekday(y, 1, 1, 3), 'Martin Luther King Jr. Day', '13:00')
  add(nthWeekday(y, 2, 1, 3), 'Presidents Day', '13:00')
  add(shiftDateISO(easter(y), -2), 'Good Friday', null)
  add(nthWeekday(y, 5, 1, -1), 'Memorial Day', '13:00')
  if (y >= 2022) fixed('06-19', 'Juneteenth', '13:00')
  const july4 = fixed('07-04', 'Independence Day', '13:00')
  if (!july4.shifted && dowOf(july4.date) >= 2) add(iso(y, 7, 3), 'Day before Independence Day', '13:15')
  add(nthWeekday(y, 9, 1, 1), 'Labor Day', '13:00')
  const thanksgiving = nthWeekday(y, 11, 4, 4)
  add(thanksgiving, 'Thanksgiving Day', '13:00')
  add(shiftDateISO(thanksgiving, 1), 'Day after Thanksgiving', '13:15')
  const xmas = fixed('12-25', 'Christmas Day', null)
  const eveDow = dowOf(iso(y, 12, 24))
  if (!xmas.shifted && eveDow >= 1 && eveDow <= 4) add(iso(y, 12, 24), 'Christmas Eve', '13:15')

  for (const [date, o] of Object.entries(HOLIDAY_OVERRIDES)) {
    if (!date.startsWith(`${y}-`)) continue
    const i = out.findIndex(h => h.date === date)
    if (o === null) { if (i >= 0) out.splice(i, 1) } else if (i >= 0) out[i] = { ...out[i], ...o, date }
    else if (o.name) out.push({ name: o.name, close: o.close ?? null, date })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

const ruleCache = new Map<number, HolidayBase[]>()
const rulesFor = (y: number) => {
  let r = ruleCache.get(y)
  if (!r) { r = rules(y); ruleCache.set(y, r) }
  return r
}
const closedAllDay = (date: string) => rulesFor(Number(date.slice(0, 4))).some(h => h.date === date && h.close === null)

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// The session for trading day T opens at 18:00 ET the evening before (Sunday for a
// Monday), so after `date` the market reopens the evening before the next weekday
// that isn't closed all day.
function reopenAfter(date: string): string {
  let t = shiftDateISO(date, 1)
  while (dowOf(t) === 0 || dowOf(t) === 6 || closedAllDay(t)) t = shiftDateISO(t, 1)
  return shiftDateISO(t, -1)
}

const yearCache = new Map<number, MarketHoliday[]>()
export function holidaysForYear(y: number): MarketHoliday[] {
  let list = yearCache.get(y)
  if (!list) {
    list = rulesFor(y).map(h => {
      const r = reopenAfter(h.date)
      return { ...h, reopenDate: r, reopen: `6:00 PM ET ${WEEKDAYS[dowOf(r)]} ${MONTHS[Number(r.slice(5, 7)) - 1]} ${Number(r.slice(8, 10))}` }
    })
    yearCache.set(y, list)
  }
  return list
}

export const holidayOn = (date: string): MarketHoliday | null =>
  holidaysForYear(Number(date.slice(0, 4))).find(h => h.date === date) ?? null

export function holidaysBetween(from: string, to: string): MarketHoliday[] {
  const out: MarketHoliday[] = []
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    out.push(...holidaysForYear(y).filter(h => h.date >= from && h.date <= to))
  }
  return out
}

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
