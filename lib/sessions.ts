import type { Session } from './types'

// Trading sessions in US-Eastern, covering all 24 hours. Must match the database's
// public.session_for() (migration 20261228000100_london_open.sql), which also fills the
// session automatically on save when it's left blank.
//
// London starts when London opens, 8:00 AM there. That is 3:00 AM ET, except in the weeks
// when only one of the two has changed its clocks (two in March, one around November 1):
// then it's 4:00 AM ET. londonOpens() works it out for any date; Asia runs until then.
// `hours` are the usual ones; sessionHours() has those of one date.
export const SESSIONS: { value: Session; label: string; hours: string }[] = [
  { value: 'asia', label: 'Asia', hours: '18:00–03:00' },
  { value: 'london', label: 'London', hours: '03:00–07:00' },
  { value: 'ny_pre', label: 'NY Pre-open', hours: '07:00–09:30' },
  { value: 'ny_am', label: 'NY AM', hours: '09:30–12:00' },
  { value: 'ny_lunch', label: 'NY Lunch', hours: '12:00–13:30' },
  { value: 'ny_pm', label: 'NY PM', hours: '13:30–18:00' },
]

export const sessionLabel = (s: string | null | undefined) => SESSIONS.find(x => x.value === s)?.label ?? 'Untagged'

const hourIn = (timeZone: string) => {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' })
  return (t: number) => Number(f.format(t))
}
const londonHour = hourIn('Europe/London'), etHour = hourIn('America/New_York')
const opens = new Map<string, string>()

// When London opens on `date` (YYYY-MM-DD), as "HH:MM" ET. The usual 03:00 without a date.
export function londonOpens(date: string | null | undefined): string {
  if (!date) return '03:00'
  let open = opens.get(date)
  if (!open) {
    const t = Date.parse(`${date}T08:00:00Z`) // both places change their clocks before this
    open = Number.isNaN(t) ? '03:00' : `${String(8 - (londonHour(t) - etHour(t))).padStart(2, '0')}:00`
    opens.set(date, open)
  }
  return open
}

// A session's hours on `date`: '04:00–07:00' for London in the weeks described above.
export function sessionHours(session: Session, date: string | null | undefined): string {
  const { hours } = SESSIONS.find(s => s.value === session)!
  if (session === 'asia') return `${hours.slice(0, 5)}–${londonOpens(date)}`
  return session === 'london' ? `${londonOpens(date)}–${hours.slice(-5)}` : hours
}

// "HH:MM" or "HH:MM:SS" (ET) on `date` -> session, or '' when there's no time.
export function sessionFor(time: string | null | undefined, date: string | null | undefined): Session | '' {
  if (!time) return ''
  const t = time.slice(0, 5)
  if (t >= '18:00' || t < londonOpens(date)) return 'asia'
  if (t < '07:00') return 'london'
  if (t < '09:30') return 'ny_pre'
  if (t < '12:00') return 'ny_am'
  if (t < '13:30') return 'ny_lunch'
  return 'ny_pm'
}
