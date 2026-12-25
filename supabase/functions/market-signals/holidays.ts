// CME equity-futures holidays and early closes, worked out from CME's rules for any year.
// Pure logic, shared by the web app (lib/marketCalendar.ts) and the market-signals Edge
// Function (tradePlan.ts). All dates are ET calendar dates; times are ET, 24-hour.

import { addDays } from './signal.ts'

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
export const dowOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()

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
  if (dow === 6) return { date: addDays(date, -1), shifted: true }
  if (dow === 0) return { date: addDays(date, 1), shifted: true }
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
  add(addDays(easter(y), -2), 'Good Friday', null)
  add(nthWeekday(y, 5, 1, -1), 'Memorial Day', '13:00')
  if (y >= 2022) fixed('06-19', 'Juneteenth', '13:00')
  const july4 = fixed('07-04', 'Independence Day', '13:00')
  if (!july4.shifted && dowOf(july4.date) >= 2) add(iso(y, 7, 3), 'Day before Independence Day', '13:15')
  add(nthWeekday(y, 9, 1, 1), 'Labor Day', '13:00')
  const thanksgiving = nthWeekday(y, 11, 4, 4)
  add(thanksgiving, 'Thanksgiving Day', '13:00')
  add(addDays(thanksgiving, 1), 'Day after Thanksgiving', '13:15')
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
  let t = addDays(date, 1)
  while (dowOf(t) === 0 || dowOf(t) === 6 || closedAllDay(t)) t = addDays(t, 1)
  return addDays(t, -1)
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
