import { CalendarClock } from 'lucide-react'
import { etCalendarDate } from '@/lib/risk'
import { upcoming, etTimeLabel, holidaySentence, type MarketCalendar, type MarketEvent } from '@/lib/marketCalendar'
import type { CalendarHealth } from '@/lib/marketCalendarLoad'

const HOLIDAY_DAYS_AHEAD = 3
const EVENT_DAYS_AHEAD = 1

const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })

// Releases at the same minute read as one line: "ISM Services PMI, Factory Orders at 10:00 AM ET".
function group(events: MarketEvent[]): { date: string; time: string | null; names: string[] }[] {
  const out: { date: string; time: string | null; names: string[] }[] = []
  for (const e of events) {
    const last = out[out.length - 1]
    if (last && last.date === e.date && last.time === e.time) last.names.push(e.name)
    else out.push({ date: e.date, time: e.time, names: [e.name] })
  }
  return out
}

// CME holidays/early closes in the next few days, and high-impact US releases today or
// tomorrow. Server component: "today" is the ET calendar date (the server clock is UTC).
export default function MarketCalendarAlert({ calendar, health }: { calendar: MarketCalendar; health: CalendarHealth }) {
  const today = etCalendarDate()
  const { holidays } = upcoming(calendar, today, HOLIDAY_DAYS_AHEAD)
  const { events } = upcoming(calendar, today, EVENT_DAYS_AHEAD)
  const stale = health.stale // no successful update in 2 days (lib/marketCalendarLoad)
  if (holidays.length === 0 && events.length === 0 && !stale) return null

  const when = (date: string) => (date === today ? 'Today' : dayLabel(date))

  return (
    <div className="shrink-0 px-4 pt-4 lg:px-8">
      <div className="flex items-start gap-3 rounded-lg px-4 py-2.5 text-sm"
        style={{ background: 'color-mix(in srgb, var(--blue) 10%, transparent)', border: '1px solid var(--blue)' }}>
        <CalendarClock size={16} style={{ color: 'var(--blue)' }} className="shrink-0 mt-0.5" />
        <div className="space-y-0.5" style={{ color: 'var(--text)' }}>
          {holidays.map(h => <p key={h.date}>{when(h.date)} · {h.name}: {holidaySentence(h)}.</p>)}
          {group(events).map(g => (
            <p key={`${g.date}-${g.time}-${g.names[0]}`}>
              {when(g.date)} · {g.names.join(', ')} {g.time ? `at ${etTimeLabel(g.time)}` : '(time not announced yet)'}.
            </p>
          ))}
          {stale && (
            <p style={{ color: 'var(--yellow)' }}>
              The market calendar hasn&apos;t updated {health.lastSync ? `since ${dayLabel(health.lastSync.slice(0, 10))}` : 'yet'}
              {' '}— upcoming releases may be missing.{health.lastError?.detail ? ` Last error: ${health.lastError.detail}` : ''}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
