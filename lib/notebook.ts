import { tradingDate } from './risk'

// Notebook date/time helpers. Always US-Eastern, never the device or server zone:
// the page is server-rendered in UTC and hydrated in the browser, so any
// zone-less formatting renders different text on each side (hydration mismatch),
// and the rest of the app keys days on ET anyway.

const ET = 'America/New_York'

const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: ET, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

// ET calendar date (YYYY-MM-DD) and wall time (HH:MM) of a timestamp.
export function etParts(iso: string): { date: string; time: string } {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(iso)).map(x => [x.type, x.value]))
  const hour = String(parseInt(p.hour, 10) % 24).padStart(2, '0')
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${hour}:${p.minute}` }
}

// The trading day a note belongs to — 18:00 ET rollover, same as trades: a Sunday
// 19:00 ET note sits with Monday's session.
export function noteTradingDay(iso: string): string {
  const { date, time } = etParts(iso)
  return tradingDate(date, time)
}

const timeFmt = new Intl.DateTimeFormat('en-US', { timeZone: ET, hour: 'numeric', minute: '2-digit' })
export const fmtNoteTime = (iso: string) => timeFmt.format(new Date(iso))

// Label for a YYYY-MM-DD day key. Noon UTC + UTC formatting = that calendar date
// regardless of zone.
const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
export const fmtDayKey = (day: string) => dayFmt.format(new Date(`${day}T12:00:00Z`))
