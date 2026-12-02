// What the futures market is doing right now, in US-Eastern: which session (same
// definitions as lib/sessions), when it ends, and whether it's one you've said you
// don't trade (Trading Plan rules). CME equity futures: Sunday 6pm – Friday 5pm ET,
// with a daily break 5–6pm, plus the holiday closures in lib/marketCalendar.

import { SESSIONS, sessionFor } from './sessions'
import { MARKET_HOLIDAYS } from './marketCalendar'
import { shiftDateISO } from './risk'
import type { Session } from './types'

export interface ClockState {
  open: boolean
  title: string          // 'London', 'Market closed', 'Daily break', 'Thanksgiving Day'
  session: Session | null
  blocked: boolean       // open, in a session you don't trade
  until: string | null   // open: when this session ends ('7:00 AM ET')
  earlyClose: boolean    // the market closes early today, at `until`
  next: string | null    // blocked: your next session ('London at 2:00 AM ET'); closed: when it opens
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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Holiday closures as [from, to) windows: from the early close (or 5pm the day before,
// for a day closed outright) until the reopen time in the holiday's `reopen` text.
const CLOSURES = MARKET_HOLIDAYS.flatMap(h => {
  const m = /(\d{1,2}):(\d{2}) (AM|PM) ET \w{3} (\w{3}) (\d{1,2})/.exec(h.reopen)
  const month = m ? MONTHS.indexOf(m[4]) : -1
  if (!m || month < 0) return []
  const hYear = Number(h.date.slice(0, 4)), hMonth = Number(h.date.slice(5, 7)) - 1
  const year = month < hMonth ? hYear + 1 : hYear
  const reopenDate = `${year}-${String(month + 1).padStart(2, '0')}-${m[5].padStart(2, '0')}`
  const hour = (Number(m[1]) % 12) + (m[3] === 'PM' ? 12 : 0)
  const reopenTime = `${String(hour).padStart(2, '0')}:${m[2]}`
  const from = h.close ? wall(h.date, h.close) : wall(shiftDateISO(h.date, -1), '17:00')
  return [{ name: h.name, from, to: wall(reopenDate, reopenTime), reopen: h.reopen }]
})

const START = Object.fromEntries(SESSIONS.map(s => [s.value, s.hours.slice(0, 5)])) as Record<Session, string>
// Session ends; NY PM runs to the 5pm close (6pm is the next day's Asia open).
const END = { ...Object.fromEntries(SESSIONS.map(s => [s.value, s.hours.slice(-5)])), ny_pm: '17:00' } as Record<Session, string>

export function marketClock(now: Date, blocked: readonly string[] = []): ClockState {
  const { date, hhmm, dow } = etParts(now)
  const closed = (title: string, next: string): ClockState =>
    ({ open: false, title, session: null, blocked: false, until: null, earlyClose: false, next })

  const at = wall(date, hhmm)
  const holiday = CLOSURES.find(c => at >= c.from && at < c.to)
  if (holiday) return closed(holiday.name, `Opens ${holiday.reopen}`)
  if (dow === 6 || (dow === 5 && hhmm >= '17:00')) return closed('Market closed', 'Opens Sun 6:00 PM ET')
  if (dow === 0 && hhmm < '18:00') return closed('Market closed', 'Opens 6:00 PM ET')
  if (hhmm >= '17:00' && hhmm < '18:00') return closed('Daily break', 'Opens 6:00 PM ET')

  const session = sessionFor(hhmm) as Session
  let until = END[session]
  const early = MARKET_HOLIDAYS.find(h => h.date === date && h.close && hhmm < h.close)
  const earlyClose = !!early && session !== 'asia' && early.close! < until
  if (earlyClose) until = early!.close!

  const isBlocked = blocked.includes(session)
  let next: string | null = null
  if (isBlocked) {
    const i = SESSIONS.findIndex(s => s.value === session)
    for (let k = 1; k < SESSIONS.length; k++) {
      const s = SESSIONS[(i + k) % SESSIONS.length]
      if (!blocked.includes(s.value)) { next = `${s.label} at ${fmt12(START[s.value])} ET`; break }
    }
  }
  return {
    open: true, title: SESSIONS.find(s => s.value === session)!.label, session, blocked: isBlocked,
    until: `${fmt12(until)} ET`, earlyClose, next,
  }
}
