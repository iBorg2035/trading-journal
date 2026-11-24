import { CalendarClock } from 'lucide-react'
import { etCalendarDate } from '@/lib/risk'
import { upcoming, etTimeLabel, type MarketHoliday, type MarketEvent } from '@/lib/marketCalendar'

const HOLIDAY_DAYS_AHEAD = 3
const EVENT_DAYS_AHEAD = 1

const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })

// CME holidays/early closes in the next few days, and FOMC/CPI/NFP today or tomorrow.
// Server component: "today" is the ET calendar date (the server clock is UTC).
export default function MarketCalendarAlert() {
  const today = etCalendarDate()
  const { holidays } = upcoming(today, HOLIDAY_DAYS_AHEAD)
  const { events } = upcoming(today, EVENT_DAYS_AHEAD)
  if (holidays.length === 0 && events.length === 0) return null

  const when = (date: string) => (date === today ? 'Today' : dayLabel(date))
  const holidayLine = (h: MarketHoliday) =>
    `${when(h.date)} · ${h.name}: CME equity futures ${h.close ? `close early at ${etTimeLabel(h.close)}` : 'are closed all day'}, reopening ${h.reopen}.`
  const eventLine = (e: MarketEvent) => `${when(e.date)} · ${e.name} at ${etTimeLabel(e.time)}.`

  return (
    <div className="shrink-0 px-4 pt-4 lg:px-8">
      <div className="flex items-start gap-3 rounded-lg px-4 py-2.5 text-sm"
        style={{ background: 'rgba(96,165,250,0.10)', border: '1px solid #60a5fa' }}>
        <CalendarClock size={16} style={{ color: '#60a5fa' }} className="shrink-0 mt-0.5" />
        <div className="space-y-0.5" style={{ color: 'var(--text)' }}>
          {holidays.map(h => <p key={h.date}>{holidayLine(h)}</p>)}
          {events.map(e => <p key={`${e.date}-${e.kind}`}>{eventLine(e)}</p>)}
        </div>
      </div>
    </div>
  )
}
