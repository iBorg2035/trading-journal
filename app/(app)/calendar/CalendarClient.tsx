'use client'

import { negUsd, signedUsd } from '@/lib/format'
import { useState, useMemo, useEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight, NotebookPen } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { tradingDate } from '@/lib/risk'
import { holidayOn, newsEventsOn, holidayText, etTimeLabel, type MarketCalendar } from '@/lib/marketCalendar'
import { setupLabel, setupMeta, type SetupId } from '@/supabase/functions/market-signals/setups'

interface DayTrade { date: string; time: string | null; net_pnl: number; gross_pnl: number; fees: number }

// Format a Date using LOCAL components. toISOString() returns UTC, which shifts the
// calendar day +1 for US traders after ~8pm ET — making real trades vanish from the
// grid and mis-highlighting "today". Trades are stored with their local date.
function localISO(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Index of the Sunday that starts `iso`'s week, in whole days since the epoch —
// UTC arithmetic, so the browser's timezone can't shift it.
function weekIndex(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`)
  return Math.round(d.getTime() / 86400000) - d.getUTCDay()
}

const fmt = signedUsd

// Marks a day that has notebook notes or screenshots (clicking the day opens them).
function NotesMark() {
  return (
    <span title="Has notes or screenshots" aria-label="Has notes or screenshots" className="p-1" style={{ color: 'var(--text-muted)' }}>
      <NotebookPen size={13} />
    </span>
  )
}

function MonthGrid({ y, m, mini = false, byDate, todayStr, onDayClick, calendar, noteDays, signalDays }: {
  y: number; m: number; mini?: boolean
  noteDays: Set<string>
  signalDays: Record<string, SetupId[]>
  byDate: Record<string, { net: number; count: number }>
  todayStr: string
  onDayClick: (dateStr: string) => void
  calendar: MarketCalendar
}) {
  const firstDay = new Date(y, m, 1).getDay()
  const daysInMonth = new Date(y, m + 1, 0).getDate()
  type Cell = { key: string; empty: true } | { key: string; empty: false; day: number }
  const cells: Cell[] = [
    ...Array.from({ length: firstDay }, (_, i) => ({ key: `e${i}`, empty: true as const })),
    ...Array.from({ length: daysInMonth }, (_, i) => ({ key: String(i + 1), empty: false as const, day: i + 1 })),
  ]
  // Pad the tail so full weeks chunk cleanly (the weekly-total column needs rows).
  while (cells.length % 7 !== 0) cells.push({ key: `t${cells.length}`, empty: true })
  const weeks: Cell[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  const monthStr = `${y}-${String(m + 1).padStart(2, '0')}`
  const dateOf = (day: number) => `${monthStr}-${String(day).padStart(2, '0')}`

  if (mini) {
    return (
      <div className="rounded-xl overflow-hidden">
        <div className="grid grid-cols-7 mb-1">
          {['S','M','T','W','T','F','S'].map((d, i) => (
            <div key={i} className="text-center" style={{ fontSize: 9, color: 'var(--text-muted)' }}>{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {cells.map(cell => {
            if (cell.empty) return <div key={cell.key} className="aspect-square" />
            const dateStr = dateOf(cell.day)
            const dayData = byDate[dateStr]
            const isToday = dateStr === todayStr
            const isWin = dayData && dayData.net > 0
            const isLoss = dayData && dayData.net < 0
            return (
              <div key={cell.key} onClick={() => (dayData || noteDays.has(dateStr)) && onDayClick(dateStr)}
                className="aspect-square flex items-center justify-center rounded-full text-xs"
                style={{
                  background: isToday ? 'var(--accent)' : isWin ? 'color-mix(in srgb, var(--green) 20%, transparent)' : isLoss ? 'color-mix(in srgb, var(--red) 20%, transparent)' : 'transparent',
                  color: isToday ? '#000' : 'var(--text)',
                  fontSize: 10,
                  cursor: dayData || noteDays.has(dateStr) ? 'pointer' : 'default',
                }}>
                {cell.day}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  // Full month view: tinted day cells (win/loss visible at a glance, not just small
  // text) plus a weekly-total column on the right.
  // minWidth: on a phone the grid scrolls sideways inside its card instead of
  // squashing P&L text; at lg+ the content area is always wider, so no change there.
  const gridCols = { display: 'grid', gridTemplateColumns: 'repeat(7, 1fr) 92px', minWidth: 640 } as const
  return (
    <div className="rounded-xl overflow-x-auto" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <div style={{ ...gridCols, borderBottom: '1px solid var(--border)' }}>
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
          <div key={d} className="py-3 text-center text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{d}</div>
        ))}
        <div className="py-3 text-center text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)', borderLeft: '1px solid var(--border)' }}>Week</div>
      </div>
      {weeks.map((week, wi) => {
        const weekDays = week.filter((c): c is { key: string; empty: false; day: number } => !c.empty)
        const weekNet = weekDays.reduce((s, c) => s + (byDate[dateOf(c.day)]?.net ?? 0), 0)
        const weekCount = weekDays.reduce((s, c) => s + (byDate[dateOf(c.day)]?.count ?? 0), 0)
        return (
          <div key={wi} style={gridCols}>
            {week.map(cell => {
              if (cell.empty) return <div key={cell.key} className="min-h-24" style={{ borderRight: '1px solid var(--border)', borderBottom: '1px solid var(--border)' }} />
              const dateStr = dateOf(cell.day)
              const dayData = byDate[dateStr]
              const isToday = dateStr === todayStr
              const isWin = dayData && dayData.net > 0
              const isLoss = dayData && dayData.net < 0
              return (
                <div key={cell.key} onClick={() => (dayData || noteDays.has(dateStr)) && onDayClick(dateStr)}
                  className="min-h-24 p-2 flex flex-col transition-colors"
                  style={{
                    borderRight: '1px solid var(--border)',
                    borderBottom: '1px solid var(--border)',
                    background: isWin ? 'color-mix(in srgb, var(--green) 8%, transparent)' : isLoss ? 'color-mix(in srgb, var(--red) 8%, transparent)' : isToday ? 'color-mix(in srgb, var(--green) 5%, transparent)' : 'transparent',
                    cursor: dayData || noteDays.has(dateStr) ? 'pointer' : 'default',
                  }}>
                  <div className="flex items-start justify-between">
                    <span className="text-sm mb-1 w-7 h-7 flex items-center justify-center rounded-full"
                      style={{ color: isToday ? '#000' : 'var(--text)', background: isToday ? 'var(--accent)' : 'transparent', fontWeight: isToday ? 600 : 400 }}>
                      {cell.day}
                    </span>
                    {noteDays.has(dateStr) && <NotesMark />}
                  </div>
                  <MarketBadges date={dateStr} calendar={calendar} signals={signalDays[dateStr] ?? []} />
                  {dayData && (
                    <div className="mt-auto">
                      <p className="text-xs font-semibold" style={{ color: isWin ? 'var(--green)' : isLoss ? 'var(--red)' : 'var(--text)' }}>{fmt(dayData.net)}</p>
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{dayData.count} trade{dayData.count > 1 ? 's' : ''}</p>
                    </div>
                  )}
                </div>
              )
            })}
            <div className="min-h-24 p-2 flex flex-col items-center justify-center" style={{ borderBottom: '1px solid var(--border)', borderLeft: '1px solid var(--border)', background: 'var(--bg)' }}>
              {weekCount > 0 ? (
                <>
                  <p className="text-xs font-semibold" style={{ color: weekNet > 0 ? 'var(--green)' : weekNet < 0 ? 'var(--red)' : 'var(--text)' }}>{fmt(weekNet)}</p>
                  <p style={{ fontSize: 10, color: 'var(--text-muted)' }}>{weekCount} trade{weekCount > 1 ? 's' : ''}</p>
                </>
              ) : (
                <p style={{ fontSize: 10, color: 'var(--text-muted)' }}>—</p>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// CME holiday / early close and FOMC-CPI-NFP markers for one day (lib/marketCalendar),
// plus a purple badge for each market signal that fired that day (lib/marketSignals).
function MarketBadges({ date, calendar, signals }: { date: string; calendar: MarketCalendar; signals: SetupId[] }) {
  const holiday = holidayOn(date)
  const events = newsEventsOn(calendar, date)
  if (!holiday && events.length === 0 && signals.length === 0) return null
  const badge = { fontSize: 10, lineHeight: '14px' }
  return (
    <div className="flex flex-wrap gap-1 mb-1">
      {holiday && (
        <span className="px-1.5 rounded" title={`${holiday.name}: ${holidayText(holiday)}`}
          style={{ ...badge, background: 'color-mix(in srgb, var(--yellow) 15%, transparent)', color: 'var(--yellow)' }}>
          {holiday.close ? `Closes ${etTimeLabel(holiday.close).replace(' ET', '')}` : 'Closed'}
        </span>
      )}
      {events.map(e => (
        <span key={e.kind} className="px-1.5 rounded" title={e.time ? `${e.name} at ${etTimeLabel(e.time)}` : e.name}
          style={{ ...badge, background: 'color-mix(in srgb, var(--blue) 15%, transparent)', color: 'var(--blue)' }}>
          {e.kind}
        </span>
      ))}
      {signals.map(id => {
        const meta = setupMeta(id)
        return meta && (
          <span key={id} className="px-1.5 rounded" title={`${setupLabel(meta)}: ${meta.title}`}
            style={{ ...badge, background: 'color-mix(in srgb, var(--purple) 15%, transparent)', color: 'var(--purple)' }}>
            {meta.badge}
          </span>
        )
      })}
    </div>
  )
}

export default function CalendarClient({ trades: rawTrades, today: initialToday, calendar, noteDays: noteDayList, signalDays }: {
  trades: DayTrade[]; today: string
  noteDays: string[] // days with notebook notes or journal screenshots
  signalDays: Record<string, SetupId[]> // market signals that fired, by day (lib/marketSignals)
  calendar: MarketCalendar // FOMC / CPI / NFP days for the badges (loaded on the server)
}) {
  // Bucket by TRADING day (18:00 ET rollover), like Dashboard/Trades/Analytics: a
  // Sunday-evening trade belongs to Monday. Re-dated once here so every view, total
  // and click-through below reads the trading day. (Read-only page — nothing is saved.)
  const trades = useMemo(() => rawTrades.map(t => ({ ...t, date: tradingDate(t.date, t.time) })), [rawTrades])
  // "Today" comes from the server in America/New_York, not `new Date()` here: this
  // component is server-rendered in UTC, so from ~8pm ET the SSR HTML highlighted
  // tomorrow, and React doesn't patch mismatched style attributes on hydration.
  // The prop is only the INITIAL value (so hydration matches); the effect below
  // keeps it current if the tab stays open past midnight ET.
  const [todayStr, setTodayStr] = useState(initialToday)
  const todayRef = useRef(initialToday)
  // Built at local NOON so neither the UTC server nor any browser timezone can
  // shift it to an adjacent calendar day; localISO() round-trips it exactly.
  const today = new Date(`${todayStr}T12:00:00`)
  const [year, setYear] = useState(today.getFullYear())
  const [month, setMonth] = useState(today.getMonth())
  const [view, setView] = useState<'year' | 'month' | 'week'>('month')
  const router = useRouter()
  const noteDays = useMemo(() => new Set(noteDayList), [noteDayList])

  const byDate = useMemo(() => {
    const map: Record<string, { net: number; count: number }> = {}
    for (const t of trades) {
      if (!map[t.date]) map[t.date] = { net: 0, count: 0 }
      map[t.date].net += t.net_pnl ?? 0
      map[t.date].count++
    }
    return map
  }, [trades])

  // A day opens in the Journal: its trades on the left, its Notebook notes and
  // screenshots (scrolled to) on the right.
  function goToDay(dateStr: string) {
    router.push(`/journal?date=${dateStr}&focus=notebook`)
  }

  function prevPeriod() {
    if (view === 'year') { setYear(y => y - 1) }
    else if (view === 'month') { if (month === 0) { setYear(y => y - 1); setMonth(11) } else setMonth(m => m - 1) }
    else { // week — go back 7 days from current week start
      const d = getWeekStart()
      d.setDate(d.getDate() - 7)
      setYear(d.getFullYear()); setMonth(d.getMonth())
      setWeekOffset(w => w - 1)
    }
  }

  function nextPeriod() {
    if (view === 'year') { setYear(y => y + 1) }
    else if (view === 'month') { if (month === 11) { setYear(y => y + 1); setMonth(0) } else setMonth(m => m + 1) }
    else {
      // Mirror prevPeriod — keep year/month in sync with the new week so switching
      // to Month view afterward shows the week's actual month, not the stale one.
      const d = getWeekStart()
      d.setDate(d.getDate() + 7)
      setYear(d.getFullYear()); setMonth(d.getMonth())
      setWeekOffset(w => w + 1)
    }
  }

  // Week view state
  const [weekOffset, setWeekOffset] = useState(0)

  // Roll "today" over at midnight ET: poll once a minute and re-check when the tab
  // becomes visible again (timers are throttled in background tabs). No check on
  // mount — the server prop is fresh then. Only the highlight and the Today target
  // move: the week view is anchored on today + weekOffset, so the offset is
  // compensated when today crosses into a new week, keeping the viewed week put.
  useEffect(() => {
    const etDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' })
    function check() {
      const next = etDate.format(new Date())
      const prev = todayRef.current
      if (next === prev) return
      todayRef.current = next
      setTodayStr(next)
      const weeks = (weekIndex(next) - weekIndex(prev)) / 7
      if (weeks !== 0) setWeekOffset(w => w - weeks)
    }
    const id = setInterval(check, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible) }
  }, [])

  function getWeekStart() {
    const d = new Date(today)
    d.setDate(d.getDate() - d.getDay() + weekOffset * 7)
    return d
  }

  const weekStart = getWeekStart()
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart)
    d.setDate(weekStart.getDate() + i)
    return d
  })

  // Stats for current period
  const periodPrefix = view === 'year'
    ? `${year}-`
    : view === 'month'
    ? `${year}-${String(month + 1).padStart(2, '0')}`
    : ''

  const periodTrades = view === 'week'
    ? trades.filter(t => {
        const ws = localISO(weekStart)
        const we = localISO(weekDays[6])
        return t.date >= ws && t.date <= we
      })
    : trades.filter(t => t.date.startsWith(periodPrefix))

  const periodNet = periodTrades.reduce((s, t) => s + t.net_pnl, 0)
  const periodGross = periodTrades.reduce((s, t) => s + t.gross_pnl, 0)
  const periodFees = periodTrades.reduce((s, t) => s + t.fees, 0)
  const tradingDays = new Set(periodTrades.map(t => t.date)).size
  const winDays = [...new Set(periodTrades.map(t => t.date))].filter(d => (byDate[d]?.net ?? 0) > 0).length

  // Period label
  const periodLabel = view === 'year'
    ? String(year)
    : view === 'month'
    ? `${new Date(year, month).toLocaleString('default', { month: 'long' })} ${year}`
    : `${weekStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${weekDays[6].toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div className="flex gap-1 p-1 rounded-lg" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          {(['year', 'month', 'week'] as const).map(v => (
            <button key={v} onClick={() => { setView(v); setWeekOffset(0) }}
              className="px-4 py-1.5 rounded-md text-sm capitalize transition-colors"
              style={{ background: view === v ? 'var(--accent)' : 'transparent', color: view === v ? '#000' : 'var(--text-muted)' }}>
              {v}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <button onClick={prevPeriod} aria-label="Previous period" className="p-2 rounded-lg" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <ChevronLeft size={16} />
          </button>
          <span className="font-semibold text-lg sm:min-w-56 text-center">{periodLabel}</span>
          <button onClick={nextPeriod} aria-label="Next period" className="p-2 rounded-lg" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <ChevronRight size={16} />
          </button>
          <button onClick={() => { setYear(today.getFullYear()); setMonth(today.getMonth()); setWeekOffset(0) }}
            className="px-4 py-1.5 rounded-lg text-sm" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            Today
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-px rounded-xl overflow-hidden" style={{ border: '1px solid var(--border)' }}>
        {[
          { label: 'Net P&L', value: fmt(periodNet), color: periodNet >= 0 ? 'var(--green)' : 'var(--red)' },
          { label: 'Gross P&L', value: fmt(periodGross), color: periodGross >= 0 ? 'var(--green)' : 'var(--red)' },
          { label: 'Fees', value: negUsd(periodFees), color: 'var(--red)' },
          { label: 'Trades', value: String(periodTrades.length), color: 'var(--text)' },
          { label: 'Win Days', value: `${winDays} / ${tradingDays}`, color: 'var(--green)' },
        ].map(s => (
          <div key={s.label} className="px-5 py-4 text-center" style={{ background: 'var(--bg-card)' }}>
            <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{s.label}</p>
            <p className="font-semibold" style={{ color: s.color }}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Views */}
      {view === 'month' && <MonthGrid y={year} m={month} byDate={byDate} todayStr={todayStr} onDayClick={goToDay} calendar={calendar} noteDays={noteDays} signalDays={signalDays} />}

      {view === 'year' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 12 }, (_, m) => {
            const mTrades = trades.filter(t => t.date.startsWith(`${year}-${String(m + 1).padStart(2, '0')}`))
            const mNet = mTrades.reduce((s, t) => s + t.net_pnl, 0)
            return (
              <div key={m} className="rounded-xl p-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
                <div className="flex items-center justify-between mb-3">
                  <p className="text-sm font-semibold">{new Date(year, m).toLocaleString('default', { month: 'short' })}</p>
                  {mTrades.length > 0 && (
                    <p className="text-xs font-semibold" style={{ color: mNet >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(mNet)}</p>
                  )}
                </div>
                <MonthGrid y={year} m={m} mini byDate={byDate} todayStr={todayStr} onDayClick={goToDay} calendar={calendar} noteDays={noteDays} signalDays={signalDays} />
              </div>
            )
          })}
        </div>
      )}

      {view === 'week' && (
        <div className="rounded-xl overflow-x-auto" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <div className="grid grid-cols-7 min-w-[560px]" style={{ borderBottom: '1px solid var(--border)' }}>
            {weekDays.map((d, i) => {
              const dateStr = localISO(d)
              const isToday = dateStr === todayStr
              return (
                <div key={i} className="py-4 px-3 text-center" style={{ borderRight: i < 6 ? '1px solid var(--border)' : 'none' }}>
                  <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>
                    {d.toLocaleString('default', { weekday: 'short' })}
                  </p>
                  <p className="text-lg font-semibold w-9 h-9 flex items-center justify-center rounded-full mx-auto"
                    style={{ background: isToday ? 'var(--accent)' : 'transparent', color: isToday ? '#000' : 'var(--text)' }}>
                    {d.getDate()}
                  </p>
                </div>
              )
            })}
          </div>
          <div className="grid grid-cols-7 min-w-[560px]" style={{ minHeight: 200 }}>
            {weekDays.map((d, i) => {
              const dateStr = localISO(d)
              const dayData = byDate[dateStr]
              const isWin = dayData && dayData.net > 0
              const isLoss = dayData && dayData.net < 0
              return (
                <div key={i} onClick={() => (dayData || noteDays.has(dateStr)) && goToDay(dateStr)}
                  className="p-3 flex flex-col gap-2"
                  style={{
                    borderRight: i < 6 ? '1px solid var(--border)' : 'none',
                    cursor: dayData || noteDays.has(dateStr) ? 'pointer' : 'default',
                    background: dayData ? (isWin ? 'color-mix(in srgb, var(--green) 5%, transparent)' : isLoss ? 'color-mix(in srgb, var(--red) 5%, transparent)' : 'transparent') : 'transparent',
                  }}>
                  {noteDays.has(dateStr) && <div className="flex justify-end -mt-1 -mr-1"><NotesMark /></div>}
                  <MarketBadges date={dateStr} calendar={calendar} signals={signalDays[dateStr] ?? []} />
                  {dayData && (
                    <>
                      <p className="text-sm font-semibold" style={{ color: isWin ? 'var(--green)' : isLoss ? 'var(--red)' : 'var(--text)' }}>
                        {fmt(dayData.net)}
                      </p>
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{dayData.count} trade{dayData.count > 1 ? 's' : ''}</p>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
