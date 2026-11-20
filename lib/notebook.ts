// Notebook date/time helpers. Always US-Eastern, never the device or server zone:
// the page is server-rendered in UTC and hydrated in the browser, so any
// zone-less formatting renders different text on each side (hydration mismatch).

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

// The day a note is filed under: its ET CALENDAR date, like Journal entries — not
// the trades' 18:00 trading-day rollover, which would file a Friday-evening recap
// under Saturday and label every evening "Today — <tomorrow>".
export const noteDay = (iso: string) => etParts(iso).date

const timeFmt = new Intl.DateTimeFormat('en-US', { timeZone: ET, hour: 'numeric', minute: '2-digit' })
export const fmtNoteTime = (iso: string) => timeFmt.format(new Date(iso))

// Label for a YYYY-MM-DD day key. Noon UTC + UTC formatting = that calendar date
// regardless of zone.
const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
export const fmtDayKey = (day: string) => dayFmt.format(new Date(`${day}T12:00:00Z`))
