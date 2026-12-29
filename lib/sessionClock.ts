// What the futures market is doing right now, in US-Eastern: which session (same
// definitions as lib/sessions), when it ends, and whether it's one you've said you
// don't trade (Trading Plan rules). CME equity futures: Sunday 6pm – Friday 5pm ET,
// with a daily break 5–6pm, plus the holiday closures in lib/marketCalendar (worked
// out by CME's rules for any year).

import { londonOpens, SESSIONS, sessionFor, sessionHours } from './sessions'
import { holidaysForYear, holidayOn } from './marketCalendar'
import { shiftDateISO } from './risk'
import type { Session } from './types'

export interface ClockState {
  open: boolean
  title: string          // 'London', 'Market closed', 'Daily break', 'Thanksgiving Day'
  session: Session | null
  blocked: boolean       // open, in a session you don't trade
  until: string | null   // open: when this session ends ('7:00 AM ET')
  earlyClose: boolean    // the market closes early today, at `until`
  next: string | null    // blocked: your next session ('London at 3:00 AM ET'); closed: when it opens
}

// '18:00' → '6:00 PM'
export function fmt12(hhmm: string): string {
  const h = Number(hhmm.slice(0, 2)), m = hhmm.slice(3, 5)
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'AM' : 'PM'}`
}

const FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
})

function etParts(now: Date): { date: string; hhmm: string; dow: number } {
  const p = Object.fromEntries(FMT.formatToParts(now).map(x => [x.type, x.value]))
  const date = `${p.year}-${p.month}-${p.day}`
  const hour = String(Number(p.hour) % 24).padStart(2, '0') // hour12:false can say "24"
  return { date, hhmm: `${hour}:${p.minute}`, dow: new Date(`${date}T12:00:00Z`).getUTCDay() }
}

// Minutes on a zone-free ET wall-clock timeline (only compared with each other).
const wall = (date: string, hhmm: string) => Date.parse(`${date}T00:00:00Z`) / 60000 + Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

// Holiday closures as [from, to) windows: from the early close (or 5pm the day before,
// for a day closed outright) until 6pm on the day the market reopens.
type Closure = { name: string; from: number; to: number; reopen: string }
const closureCache = new Map<number, Closure[]>()
function closures(year: number): Closure[] {
  let list = closureCache.get(year)
  if (!list) {
    list = holidaysForYear(year).map(h => ({
      name: h.name,
      from: h.close ? wall(h.date, h.close) : wall(shiftDateISO(h.date, -1), '17:00'),
      to: wall(h.reopenDate, '18:00'),
      reopen: h.reopen,
    }))
    closureCache.set(year, list)
  }
  return list
}

// The next morning after `date` with a market: not a weekend, nor a holiday closed outright.
function nextMorning(date: string): string {
  let d = date
  do d = shiftDateISO(d, 1)
  while ([0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()) || holidayOn(d)?.close === null)
  return d
}

export function marketClock(now: Date, blocked: readonly string[] = []): ClockState {
  const { date, hhmm, dow } = etParts(now)
  const closed = (title: string, next: string): ClockState =>
    ({ open: false, title, session: null, blocked: false, until: null, earlyClose: false, next })

  const at = wall(date, hhmm)
  const year = Number(date.slice(0, 4))
  // Closures overlap: Christmas Day's starts at 5pm on Dec 24, inside Christmas Eve's,
  // and both run to Sunday evening. The later one names the day, and the weekend after
  // it is just the weekend.
  const holiday = [...closures(year - 1), ...closures(year), ...closures(year + 1)].findLast(c => at >= c.from && at < c.to)
  if (holiday) {
    const weekend = dow === 6 || (dow === 0 && hhmm < '18:00')
    return closed(weekend ? 'Market closed' : holiday.name, `Opens ${holiday.reopen}`)
  }
  if (dow === 6 || (dow === 5 && hhmm >= '17:00')) return closed('Market closed', 'Opens Sun 6:00 PM ET')
  if (dow === 0 && hhmm < '18:00') return closed('Market closed', 'Opens 6:00 PM ET')
  if (hhmm >= '17:00' && hhmm < '18:00') return closed('Daily break', 'Opens 6:00 PM ET')

  const session = sessionFor(hhmm, date) as Session
  // The morning whose London open comes next: Asia ends there, and it may be days away.
  const morning = hhmm < londonOpens(date) ? date : nextMorning(date)
  // NY PM runs to the 5pm close (6pm is the next day's Asia open).
  let until = session === 'ny_pm' ? '17:00' : sessionHours(session, session === 'asia' ? morning : date).slice(-5)
  const today = holidayOn(date)
  const early = today?.close && hhmm < today.close ? today.close : null
  const earlyClose = !!early && session !== 'asia' && early < until
  if (earlyClose) until = early!

  const isBlocked = blocked.includes(session)
  let next: string | null = null
  if (isBlocked) {
    const i = SESSIONS.findIndex(s => s.value === session)
    for (let k = 1; k < SESSIONS.length; k++) {
      const s = SESSIONS[(i + k) % SESSIONS.length]
      if (!blocked.includes(s.value)) { next = `${s.label} at ${fmt12(sessionHours(s.value, morning).slice(0, 5))} ET`; break }
    }
  }
  return {
    open: true, title: SESSIONS.find(s => s.value === session)!.label, session, blocked: isBlocked,
    until: `${fmt12(until)} ET`, earlyClose, next,
  }
}
