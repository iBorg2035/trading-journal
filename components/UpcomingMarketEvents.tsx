import { CalendarClock } from 'lucide-react'
import { upcoming, etTimeLabel, holidaySentence, type MarketCalendar } from '@/lib/marketCalendar'
import { MARKET_CALENDAR_MIGRATION, type CalendarHealth } from '@/lib/marketCalendarLoad'

export const UPCOMING_DAYS = 14

const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

const KIND_COLOR: Record<string, string> = { FOMC: '#f472b6', CPI: '#fb923c', NFP: '#a78bfa', OTHER: '#60a5fa' }

// Calendar page: CME holidays and high-impact US releases for the next two weeks,
// and when the calendar last updated itself. Server component.
export default function UpcomingMarketEvents({ calendar, health, today }: {
  calendar: MarketCalendar
  health: CalendarHealth
  today: string // ET calendar date
}) {
  const { holidays, events } = upcoming(calendar, today, UPCOMING_DAYS - 1)
  const days = [...new Set([...holidays.map(h => h.date), ...events.map(e => e.date)])].sort()
  const muted = { color: 'var(--text-muted)' }

  return (
    <div className="rounded-xl p-6 space-y-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold flex items-center gap-2"><CalendarClock size={16} style={{ color: '#60a5fa' }} /> Market calendar · next 2 weeks</h3>
        <span className="text-xs" style={muted}>
          {health.live
            ? health.lastSync ? `Updated automatically · last ${stamp(health.lastSync)} ET` : 'Waiting for the first automatic update'
            : 'Hand-entered list (automatic updates not set up yet)'}
        </span>
      </div>

      {days.length === 0 ? (
        <p className="text-sm" style={muted}>No high-impact US releases or market holidays in the next two weeks{health.live ? ' that are known yet' : ''}.</p>
      ) : (
        <ul className="space-y-3">
          {days.map(d => (
            <li key={d} className="flex gap-4 text-sm">
              <span className="w-24 shrink-0 font-semibold" style={{ color: d === today ? 'var(--green)' : 'var(--text)' }}>{d === today ? 'Today' : dayLabel(d)}</span>
              <div className="space-y-1 min-w-0">
                {holidays.filter(h => h.date === d).map(h => (
                  <p key={h.name} style={{ color: '#facc15' }}>{h.name}: {holidaySentence(h)}</p>
                ))}
                {events.filter(e => e.date === d).map(e => (
                  <p key={`${e.kind}-${e.name}`} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="tabular-nums w-20 shrink-0" style={muted}>{e.time ? etTimeLabel(e.time).replace(' ET', '') : 'TBA'}</span>
                    <span className="px-1.5 rounded text-xs font-semibold" style={{ color: KIND_COLOR[e.kind], background: 'var(--bg)' }}>{e.kind === 'OTHER' ? 'News' : e.kind}</span>
                    <span>{e.name}</span>
                  </p>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs" style={muted}>
        {health.live
          ? <>Releases: this week&apos;s high-impact US releases from ForexFactory&apos;s calendar, refreshed twice a day, so later weeks fill in as they arrive. FOMC meetings come from the Fed&apos;s calendar. Holidays follow CME&apos;s equity-futures schedule. All times ET.</>
          : <>Run <code>{MARKET_CALENDAR_MIGRATION}</code> in the Supabase SQL Editor to have this fill itself. Holidays follow CME&apos;s equity-futures schedule. All times ET.</>}
        {health.lastError && <span style={{ color: '#facc15' }}> Last update failed ({stamp(health.lastError.at)} ET){health.lastError.detail ? `: ${health.lastError.detail}` : ''}.</span>}
      </p>
    </div>
  )
}
