'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { shiftDateISO } from '@/lib/risk'
import { mondayOf } from '@/lib/weekly'
import { ChevronLeft, ChevronRight, FileText } from 'lucide-react'
import type { Trade, JournalEntry } from '@/lib/types'

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const EMOTION_LABELS: Record<string, string> = { great: '😄', good: '🙂', neutral: '😐', bad: '😔', terrible: '😣' }
const fmt = (n: number) => `${n >= 0 ? '+' : '-'}$${Math.abs(n).toFixed(2)}`

function StatCard({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  const defaultColor = value.startsWith('+') ? 'var(--green)' : value.startsWith('-') ? 'var(--red)' : 'var(--text)'
  return (
    <div className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{label}</p>
      <p className="text-2xl font-semibold" style={{ color: color ?? defaultColor }}>{value}</p>
      {sub && <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{sub}</p>}
    </div>
  )
}

export default function ReviewClient({ trades: allTrades, journal: allJournal, month, children }: { trades: Trade[]; journal: JournalEntry[]; month: string; children?: React.ReactNode }) {
  const router = useRouter()
  const [yearStr, monStr] = month.split('-')
  const year = parseInt(yearStr, 10)
  const mon = parseInt(monStr, 10) - 1
  const [weekIdx, setWeekIdx] = useState<number | null>(null)
  // Captured once at mount — the purity rule bans `new Date()` during render, and this
  // shortcut only needs to know "today's month" as of when the page loaded.
  const [curMonth] = useState(() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  })

  function navigate(offset: number) {
    const d = new Date(year, mon + offset, 1)
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    setWeekIdx(null) // a week selection is meaningless in a different month
    router.push(`/review?month=${m}`)
  }

  // Calendar weeks within the month (split on Sundays), for the weekly drill-down.
  const weeks = useMemo(() => {
    const lastDay = new Date(year, mon + 1, 0).getDate()
    const iso = (day: number) => `${yearStr}-${monStr}-${String(day).padStart(2, '0')}`
    const out: { label: string; from: string; to: string }[] = []
    let start = 1
    while (start <= lastDay) {
      const dow = new Date(year, mon, start).getDay()
      const end = Math.min(start + (6 - dow), lastDay)
      out.push({ label: `${parseInt(monStr, 10)}/${start}–${parseInt(monStr, 10)}/${end}`, from: iso(start), to: iso(end) })
      start = end + 1
    }
    return out
  }, [year, mon, yearStr, monStr])

  // Clamp a stale selection (months have 5 or 6 calendar weeks).
  const activeWeek = weekIdx != null && weekIdx < weeks.length ? weeks[weekIdx] : null

  // Every stat and breakdown below reads these filtered views — names unchanged so
  // downstream code (and memo deps) pick them up as-is.
  const trades = useMemo(
    () => (activeWeek ? allTrades.filter(t => t.date >= activeWeek.from && t.date <= activeWeek.to) : allTrades),
    [allTrades, activeWeek],
  )
  const journal = useMemo(
    () => (activeWeek ? allJournal.filter(j => j.date >= activeWeek.from && j.date <= activeWeek.to) : allJournal),
    [allJournal, activeWeek],
  )

  // Core stats
  const netPnl = trades.reduce((s, t) => s + (t.net_pnl ?? 0), 0)
  const grossPnl = trades.reduce((s, t) => s + (t.gross_pnl ?? 0), 0)
  const fees = trades.reduce((s, t) => s + (t.fees ?? 0), 0)
  const wins = trades.filter(t => (t.net_pnl ?? 0) > 0)
  const losses = trades.filter(t => (t.net_pnl ?? 0) < 0)
  const winRate = trades.length ? ((wins.length / trades.length) * 100).toFixed(1) : '0.0'
  const avgWin = wins.length ? wins.reduce((s, t) => s + (t.net_pnl ?? 0), 0) / wins.length : 0
  const avgLoss = losses.length ? losses.reduce((s, t) => s + (t.net_pnl ?? 0), 0) / losses.length : 0
  const expectancy = trades.length ? netPnl / trades.length : 0
  const grossProfit = wins.reduce((s, t) => s + (t.net_pnl ?? 0), 0)
  const grossLoss = Math.abs(losses.reduce((s, t) => s + (t.net_pnl ?? 0), 0))
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : NaN)

  // Daily breakdown
  const byDay = useMemo(() => {
    const map: Record<string, { pnl: number; count: number; wins: number }> = {}
    for (const t of trades) {
      if (!map[t.date]) map[t.date] = { pnl: 0, count: 0, wins: 0 }
      map[t.date].pnl += t.net_pnl ?? 0
      map[t.date].count++
      if ((t.net_pnl ?? 0) > 0) map[t.date].wins++
    }
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b)).map(([date, d]) => ({
      date,
      pnl: d.pnl,
      count: d.count,
      wins: d.wins,
      winRate: ((d.wins / d.count) * 100).toFixed(0),
    }))
  }, [trades])

  const journalDates = useMemo(() => new Set(journal.map(j => j.date)), [journal])
  const greenDays = byDay.filter(d => d.pnl > 0).length
  const redDays = byDay.filter(d => d.pnl < 0).length
  const bestDay = byDay.reduce((b, d) => d.pnl > (b?.pnl ?? -Infinity) ? d : b, byDay[0])
  const worstDay = byDay.reduce((w, d) => d.pnl < (w?.pnl ?? Infinity) ? d : w, byDay[0])

  // By emotion
  const byEmotion = useMemo(() => {
    const map: Record<string, { pnl: number; count: number }> = {}
    for (const t of trades) {
      const e = t.emotion || 'untagged'
      if (!map[e]) map[e] = { pnl: 0, count: 0 }
      map[e].pnl += t.net_pnl ?? 0
      map[e].count++
    }
    return Object.entries(map).filter(([k]) => k !== 'untagged').map(([emotion, d]) => ({ emotion, ...d }))
  }, [trades])

  // By strategy
  const byStrategy = useMemo(() => {
    const map: Record<string, { pnl: number; count: number; wins: number }> = {}
    for (const t of trades) {
      if (!t.strategy) continue
      if (!map[t.strategy]) map[t.strategy] = { pnl: 0, count: 0, wins: 0 }
      map[t.strategy].pnl += t.net_pnl ?? 0
      map[t.strategy].count++
      if ((t.net_pnl ?? 0) > 0) map[t.strategy].wins++
    }
    return Object.entries(map).sort(([, a], [, b]) => b.pnl - a.pnl).map(([strategy, d]) => ({ strategy, ...d }))
  }, [trades])

  // By symbol
  const bySymbol = useMemo(() => {
    const map: Record<string, { pnl: number; count: number; wins: number }> = {}
    for (const t of trades) {
      if (!map[t.symbol]) map[t.symbol] = { pnl: 0, count: 0, wins: 0 }
      map[t.symbol].pnl += t.net_pnl ?? 0
      map[t.symbol].count++
      if ((t.net_pnl ?? 0) > 0) map[t.symbol].wins++
    }
    return Object.entries(map).sort(([, a], [, b]) => b.pnl - a.pnl).map(([symbol, d]) => ({ symbol, ...d }))
  }, [trades])

  // By setup tag
  const byTag = useMemo(() => {
    const map: Record<string, { pnl: number; count: number; wins: number }> = {}
    for (const t of trades) {
      if (!t.setup_tags) continue
      for (const tag of t.setup_tags.split(',').map(s => s.trim()).filter(Boolean)) {
        if (!map[tag]) map[tag] = { pnl: 0, count: 0, wins: 0 }
        map[tag].pnl += t.net_pnl ?? 0
        map[tag].count++
        if ((t.net_pnl ?? 0) > 0) map[tag].wins++
      }
    }
    return Object.entries(map).sort(([, a], [, b]) => b.pnl - a.pnl).map(([tag, d]) => ({ tag, ...d }))
  }, [trades])

  const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Month picker — chevrons for adjacent months, a native month input for jumps
          (January from December was 11 clicks, each a server round-trip), and a
          shortcut back to the current month. */}
      <div className="flex items-center justify-between">
        <button onClick={() => navigate(-1)} aria-label="Previous month" className="p-2 rounded-lg transition-opacity hover:opacity-70" style={cardStyle}>
          <ChevronLeft size={18} />
        </button>
        <div className="flex flex-wrap justify-center items-center gap-3">
          <h2 className="text-xl font-semibold">{MONTH_NAMES[mon]} {year}</h2>
          <input
            type="month" value={month}
            onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { setWeekIdx(null); router.push(`/review?month=${e.target.value}`) } }}
            className="px-2 py-1.5 text-sm rounded-lg" style={{ ...cardStyle, color: 'var(--text)' }}
            aria-label="Jump to month"
          />
          {month !== curMonth ? (
            <button onClick={() => { setWeekIdx(null); router.push(`/review?month=${curMonth}`) }} className="px-3 py-1.5 rounded-lg text-sm" style={{ ...cardStyle, color: 'var(--text-muted)' }}>
              This month
            </button>
          ) : null}
        </div>
        <button onClick={() => navigate(1)} aria-label="Next month" className="p-2 rounded-lg transition-opacity hover:opacity-70" style={cardStyle}>
          <ChevronRight size={18} />
        </button>
      </div>

      {/* Weekly drill-down — review one week of the month at a time. Chips show each
          calendar week's P&L so the weak week is visible before you even click. */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button onClick={() => setWeekIdx(null)}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors"
          style={{ background: activeWeek === null ? 'var(--green)' : 'var(--bg-card)', color: activeWeek === null ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
          Full Month
        </button>
        {weeks.map((w, i) => {
          const wkPnl = allTrades.filter(t => t.date >= w.from && t.date <= w.to).reduce((s, t) => s + (t.net_pnl ?? 0), 0)
          const wkCount = allTrades.filter(t => t.date >= w.from && t.date <= w.to).length
          const isActive = weekIdx === i
          return (
            <button key={w.from} onClick={() => setWeekIdx(isActive ? null : i)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors"
              style={{ background: isActive ? 'var(--green)' : 'var(--bg-card)', color: isActive ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
              {w.label}
              {wkCount > 0 && (
                <span className="ml-1.5" style={{ color: isActive ? '#000' : wkPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>
                  {fmt(wkPnl)}
                </span>
              )}
            </button>
          )
        })}
        {/* Written weekly review (prompts + saved history) for the selected week, or
            the current one. A chip week starts on Sunday (or the 1st); +1 day lands
            inside its Monday-based trading week. */}
        <Link href={activeWeek ? `/review/weekly?week=${mondayOf(shiftDateISO(activeWeek.from, 1))}` : '/review/weekly'}
          className="ml-auto px-3 py-1.5 rounded-lg text-xs font-semibold" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}>
          Weekly review →
        </Link>
      </div>

      {trades.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <FileText size={32} style={{ color: 'var(--text-muted)' }} />
          <h3 className="text-lg font-semibold mt-4">
            No trades {activeWeek ? `the week of ${activeWeek.label}` : `in ${MONTH_NAMES[mon]} ${year}`}
          </h3>
          <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
            {activeWeek ? 'Pick another week or go back to the full month.' : 'Navigate to a month with trades, or add some.'}
          </p>
        </div>
      ) : (
        <>
          {/* Key metrics */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatCard label="Trades" value={String(trades.length)} color="var(--text)" sub={`${wins.length}W / ${losses.length}L`} />
            <StatCard label="Net P&L" value={fmt(netPnl)} sub={`Gross ${fmt(grossPnl)}, Fees -$${fees.toFixed(2)}`} />
            <StatCard label="Win Rate" value={`${winRate}%`} color={parseFloat(winRate) >= 50 ? 'var(--green)' : 'var(--red)'} />
            <StatCard label="Expectancy" value={fmt(expectancy)} sub={`PF: ${Number.isNaN(profitFactor) ? 'N/A' : isFinite(profitFactor) ? profitFactor.toFixed(2) : '∞'}`} />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatCard label="Avg Win" value={fmt(avgWin)} color="var(--green)" />
            <StatCard label="Avg Loss" value={fmt(avgLoss)} color="var(--red)" />
            <StatCard label="Green Days" value={`${greenDays} / ${byDay.length}`} color="var(--green)" sub={bestDay ? `Best: ${fmt(bestDay.pnl)} on ${bestDay.date}` : undefined} />
            <StatCard label="Red Days" value={`${redDays} / ${byDay.length}`} color="var(--red)" sub={worstDay ? `Worst: ${fmt(worstDay.pnl)} on ${worstDay.date}` : undefined} />
          </div>

          {/* Where the money went (whole month; rendered by the page) */}
          {!activeWeek && children}

          {/* Daily breakdown */}
          <div className="rounded-xl overflow-hidden" style={cardStyle}>
            <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
              <h3 className="font-semibold text-sm">Daily Breakdown</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[500px]">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)' }}>
                    {['Date', 'Trades', 'Win Rate', 'Net P&L', 'Journal'].map(h => (
                      <th key={h} className="px-6 py-3 text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {byDay.map(d => (
                    <tr key={d.date} style={{ borderBottom: '1px solid var(--border)', cursor: 'pointer' }}
                      className="hover:opacity-80 transition-opacity"
                      onClick={() => router.push(`/trades?from=${d.date}&to=${d.date}`)}
                      title={`View trades on ${d.date}`}>
                      <td className="px-6 py-3">{d.date}</td>
                      <td className="px-6 py-3">{d.count}</td>
                      <td className="px-6 py-3" style={{ color: parseInt(d.winRate) >= 50 ? 'var(--green)' : 'var(--red)' }}>{d.winRate}%</td>
                      <td className="px-6 py-3 font-semibold" style={{ color: d.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(d.pnl)}</td>
                      <td className="px-6 py-3">
                        {journalDates.has(d.date) ? (
                          <button onClick={e => { e.stopPropagation(); router.push(`/journal?date=${d.date}`) }}
                            className="flex items-center gap-1 text-xs hover:opacity-70" style={{ color: 'var(--green)' }}
                            title={`Open ${d.date} in the Journal`}>
                            <FileText size={13} /> entry
                          </button>
                        ) : (
                          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Symbol breakdown */}
          {bySymbol.length > 0 && (
            <div className="rounded-xl overflow-hidden" style={cardStyle}>
              <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
                <h3 className="font-semibold text-sm">P&L by Symbol</h3>
              </div>
              {/* Scrolls sideways inside the card on narrow screens, never the page. */}
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)' }}>
                    {['Symbol', 'Trades', 'Win Rate', 'Net P&L'].map(h => (
                      <th key={h} className="px-6 py-3 text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bySymbol.map(s => (
                    <tr key={s.symbol} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="px-6 py-3 font-semibold">{s.symbol}</td>
                      <td className="px-6 py-3">{s.count}</td>
                      <td className="px-6 py-3" style={{ color: (s.wins / s.count * 100) >= 50 ? 'var(--green)' : 'var(--red)' }}>{(s.wins / s.count * 100).toFixed(0)}%</td>
                      <td className="px-6 py-3 font-semibold" style={{ color: s.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(s.pnl)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          )}

          {/* Setup tags breakdown */}
          {byTag.length > 0 && (
            <div className="rounded-xl overflow-hidden" style={cardStyle}>
              <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
                <h3 className="font-semibold text-sm">P&L by Setup Tag</h3>
              </div>
              {/* Scrolls sideways inside the card on narrow screens, never the page. */}
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)' }}>
                    {['Tag', 'Trades', 'Win Rate', 'Net P&L'].map(h => (
                      <th key={h} className="px-6 py-3 text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {byTag.map(t => (
                    <tr key={t.tag} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="px-6 py-3">{t.tag}</td>
                      <td className="px-6 py-3">{t.count}</td>
                      <td className="px-6 py-3" style={{ color: (t.wins / t.count * 100) >= 50 ? 'var(--green)' : 'var(--red)' }}>{(t.wins / t.count * 100).toFixed(0)}%</td>
                      <td className="px-6 py-3 font-semibold" style={{ color: t.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(t.pnl)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          )}

          {/* Emotion breakdown */}
          {byEmotion.length > 0 && (
            <div className="rounded-xl overflow-hidden" style={cardStyle}>
              <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
                <h3 className="font-semibold text-sm">P&L by Emotion</h3>
              </div>
              {/* Scrolls sideways inside the card on narrow screens, never the page. */}
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)' }}>
                    {['Emotion', 'Trades', 'Net P&L', 'Avg P&L'].map(h => (
                      <th key={h} className="px-6 py-3 text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {byEmotion.map(e => (
                    <tr key={e.emotion} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="px-6 py-3">{EMOTION_LABELS[e.emotion] ?? e.emotion} <span className="capitalize ml-1" style={{ color: 'var(--text-muted)' }}>{e.emotion}</span></td>
                      <td className="px-6 py-3">{e.count}</td>
                      <td className="px-6 py-3 font-semibold" style={{ color: e.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(e.pnl)}</td>
                      <td className="px-6 py-3" style={{ color: 'var(--text-muted)' }}>{fmt(e.pnl / e.count)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          )}

          {/* Strategy breakdown */}
          {byStrategy.length > 0 && (
            <div className="rounded-xl overflow-hidden" style={cardStyle}>
              <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
                <h3 className="font-semibold text-sm">P&L by Strategy</h3>
              </div>
              {/* Scrolls sideways inside the card on narrow screens, never the page. */}
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)' }}>
                    {['Strategy', 'Trades', 'Win Rate', 'Net P&L'].map(h => (
                      <th key={h} className="px-6 py-3 text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {byStrategy.map(s => (
                    <tr key={s.strategy} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="px-6 py-3 font-semibold">{s.strategy}</td>
                      <td className="px-6 py-3">{s.count}</td>
                      <td className="px-6 py-3" style={{ color: (s.wins / s.count * 100) >= 50 ? 'var(--green)' : 'var(--red)' }}>{(s.wins / s.count * 100).toFixed(0)}%</td>
                      <td className="px-6 py-3 font-semibold" style={{ color: s.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(s.pnl)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          )}

          {/* Journal entries for this month */}
          {journal.length > 0 && (
            <div className="rounded-xl overflow-hidden" style={cardStyle}>
              <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
                <h3 className="font-semibold text-sm">Journal Entries ({journal.length})</h3>
              </div>
              <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {journal.map(j => {
                  const dayStats = byDay.find(d => d.date === j.date)
                  return (
                    <div key={j.id} className="px-6 py-4 space-y-2 cursor-pointer hover:opacity-90 transition-opacity"
                      onClick={() => router.push(`/journal?date=${j.date}`)}
                      title={`Open ${j.date} in the Journal`}>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <p className="text-sm font-semibold underline decoration-dotted underline-offset-4">{j.date}</p>
                          {dayStats && (
                            <span className="text-xs" style={{ color: dayStats.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>
                              {dayStats.count} trade{dayStats.count > 1 ? 's' : ''} · {fmt(dayStats.pnl)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-xs" style={{ color: 'var(--text-muted)' }}>
                          {/* != null, not &&: a logged 0h of sleep rendered a bare "0". */}
                          {j.mood != null && <span>Mood: {j.mood}/5</span>}
                          {j.sleep_hrs != null && <span>Sleep: {j.sleep_hrs}h</span>}
                        </div>
                      </div>
                      {j.market_conditions && (
                        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                          <span className="text-xs uppercase tracking-wider font-semibold">Market: </span>
                          {j.market_conditions}
                        </p>
                      )}
                      {j.notes && <p className="text-sm whitespace-pre-wrap">{j.notes}</p>}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Export hint */}
          <p className="text-xs text-center" style={{ color: 'var(--text-muted)' }}>
            Use the <strong>Export</strong> button in the header to download this month&apos;s data as CSV or JSON for external review.
          </p>
        </>
      )}
    </div>
  )
}
