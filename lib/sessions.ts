import type { Session } from './types'

// Trading sessions in US-Eastern, covering all 24 hours. Must match the database's
// public.session_for() (migration 20261011020000_ict_sessions.sql), which also fills
// the session automatically on save when it's left blank.
export const SESSIONS: { value: Session; label: string; hours: string }[] = [
  { value: 'asia', label: 'Asia', hours: '18:00–02:00' },
  { value: 'london', label: 'London', hours: '02:00–07:00' },
  { value: 'ny_pre', label: 'NY Pre-open', hours: '07:00–09:30' },
  { value: 'ny_am', label: 'NY AM', hours: '09:30–12:00' },
  { value: 'ny_lunch', label: 'NY Lunch', hours: '12:00–13:30' },
  { value: 'ny_pm', label: 'NY PM', hours: '13:30–18:00' },
]

export const sessionLabel = (s: string | null | undefined) => SESSIONS.find(x => x.value === s)?.label ?? 'Untagged'

// "HH:MM" or "HH:MM:SS" (ET) -> session, or '' when there's no time.
export function sessionFor(time: string | null | undefined): Session | '' {
  if (!time) return ''
  const t = time.slice(0, 5)
  if (t >= '18:00' || t < '02:00') return 'asia'
  if (t < '07:00') return 'london'
  if (t < '09:30') return 'ny_pre'
  if (t < '12:00') return 'ny_am'
  if (t < '13:30') return 'ny_lunch'
  return 'ny_pm'
}
