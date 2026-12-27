import { cookies } from 'next/headers'
import Link from 'next/link'
import { CalendarClock } from 'lucide-react'
import { etCalendarDate } from '@/lib/risk'
import { EVENT_LABEL, etTimeLabel, newsAhead, scheduleEnding, SCHEDULED_TO, type MarketCalendar } from '@/lib/marketCalendar'
import DismissAlertButton from './DismissAlertButton'

const COOKIE = 'tj_news_ok'

const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const daysUntil = (date: string, today: string) => Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000)

// FOMC, CPI and jobs-report days, from two weeks before. Server component. Dismissing hides
// it until the next one comes into range; MarketCalendarAlert still warns the day before.
export default async function NewsAheadAlert({ calendar }: { calendar: MarketCalendar }) {
  const today = etCalendarDate()
  const events = newsAhead(calendar, today, (await cookies()).get(COOKIE)?.value)
  const ending = scheduleEnding(today)
  if (!events.length && !ending) return null

  return (
    <div className="shrink-0 px-4 pt-4 lg:px-8">
      <div className="flex items-start gap-3 rounded-lg px-4 py-2.5 text-sm"
        style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}>
        <CalendarClock size={16} style={{ color: 'var(--blue)' }} className="shrink-0 mt-0.5" />
        <div className="flex-1 space-y-0.5">
          {events.length > 0 && (
            <p>
              <Link href="/calendar" className="underline">News days</Link> in the next 2 weeks:{' '}
              {events.map((e, i) => (
                <span key={`${e.date}-${e.kind}`}>
                  {i > 0 && ', '}
                  <span className="font-medium">{EVENT_LABEL[e.kind]}</span> {dayLabel(e.date)}{e.time ? ` at ${etTimeLabel(e.time)}` : ''}{' '}
                  <span style={{ color: 'var(--text-muted)' }}>(in {daysUntil(e.date, today)} days)</span>
                </span>
              ))}.
            </p>
          )}
          {ending && (
            <p style={{ color: 'var(--yellow)' }}>
              Jobs report and CPI dates are only loaded through {dayLabel(SCHEDULED_TO)}. Next year&apos;s need adding.
            </p>
          )}
        </div>
        {events.length > 0 && <DismissAlertButton cookie={COOKIE} value={events[events.length - 1].date} />}
      </div>
    </div>
  )
}
