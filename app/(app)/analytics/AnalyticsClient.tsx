'use client'

import { dayAxis, withIndex } from '@/lib/chartAxis'
import { axisUsd, negUsd, signedUsd, usd } from '@/lib/format'
import { useEffect, useMemo, useState } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, AreaChart, Area,
  ScatterChart, Scatter, ZAxis, ReferenceLine,
} from 'recharts'
import { computeExecutionStats, computeCommissionDrag, tradingDate, type ExecutionTrade } from '@/lib/risk'
import { computeAdherence, type RuleCheckDay } from '@/lib/adherence'
import { breakdownBy, type BreakdownRow } from '@/lib/breakdown'
import { newsDayBreakdown, coverageText, type MarketCalendar } from '@/lib/marketCalendar'
import { computeBehavior } from '@/lib/behavior'
import { computeMistakeStats } from '@/lib/mistakes'
import BreakdownTable from '@/components/BreakdownTable'
import BehaviorPatterns from '@/components/BehaviorPatterns'
import MistakeCosts from '@/components/MistakeCosts'
import { PERIODS, filterByPeriod, filterByDateRange, type Period } from '@/lib/periods'
import { SESSIONS, sessionLabel } from '@/lib/sessions'
import RulesAdherence from '@/components/RulesAdherence'
import PretradeResults from '@/components/PretradeResults'
import { computePretradeStats } from '@/lib/pretrade'
import type { PretradeCheck } from '@/lib/types'
import Link from 'next/link'
import { GitCompareArrows } from 'lucide-react'
import InsightsCard from '@/components/InsightsCard'
import AiCoach from '@/components/AiCoach'
import Combinations from '@/components/Combinations'
import { computeInsights } from '@/lib/insights'
import { ratingBreakdown } from '@/lib/rating'
import HandClosedTrades from '@/components/HandClosedTrades'
import { handClosed, loadRanges, withRanges, type TradeRange } from '@/lib/tradeRange'
import { createClient } from '@/lib/supabase/client'

interface AnalyticsTrade {
  date: string
  time: string | null
  exit_time: string | null
  net_pnl: number
  gross_pnl: number
  fees: number
  asset_type: string
  side: string
  symbol: string
  entry_price: number
  exit_price: number
  entry_qty: number
  exit_qty: number
  point_value: number
  stop_loss: number | null
  take_profit: number | null
  mae_price: number | null
  mfe_price: number | null
  session: string | null
  setup_tags: string | null
  pretrade?: PretradeCheck[] | null
  exit_reason?: string | null
  playbook?: string | null
  emotion?: string | null
  account_id?: string | null
  mistakes?: string[] | null
  followed_plan?: boolean | null
  reviewed?: boolean | null
  rating?: number | null
}

const EMOTION_LABELS: Record<string, string> = { great: '😄 Great', good: '🙂 Good', neutral: '😐 Neutral', bad: '😔 Bad', terrible: '😣 Terrible' }

const COLORS = ['var(--green)', 'var(--red)', 'var(--yellow)', 'var(--blue)', 'var(--purple)', '#f97316', '#14b8a6', '#e879f9']

// Fewest trades with the data before a section shows (R-multiples, hold time),
// and fewest trades a setup tag needs to get a row.
const MIN_SAMPLE = 10
const MIN_TAG_TRADES = 3

export default function AnalyticsClient({ trades: allTrades, rules = [], ruleDays = [], calendar }: {
  trades: AnalyticsTrade[]
  rules?: { id: string; name: string }[]
  ruleDays?: RuleCheckDay[]
  calendar: MarketCalendar // FOMC / CPI / NFP days (server-loaded; lib/marketCalendar)
}) {
  const [period, setPeriod] = useState<Period | null>(null)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  // Every stat and chart below reads this filtered view — the variable keeps the
  // name `trades` so the whole page (and each memo's deps) picks it up unchanged.
  const trades = useMemo(() => {
    let t = allTrades
    // Period buttons bucket by TRADING day (lib/periods, same as Dashboard/Trades);
    // the From/To inputs use the same trading-day basis.
    if (period) t = filterByPeriod(t, period)
    t = filterByDateRange(t, fromDate, toDate)
    return t
  }, [allTrades, period, fromDate, toDate])

  const filtersActive = period !== null || fromDate !== '' || toDate !== ''
  const insights = useMemo(() => computeInsights(trades, { calendar }), [trades, calendar])
  // The AI coach reloads the range server-side: every filter here is a contiguous
  // trading-day range, so first..last trading day of the trades shown is exactly them.
  const coachRange = useMemo(() => {
    let from = '', to = ''
    for (const t of trades) {
      const d = tradingDate(t.date, t.time)
      if (!from || d < from) from = d
      if (!to || d > to) to = d
    }
    return from ? { from, to } : null
  }, [trades])
  const byRating = useMemo(() => ratingBreakdown(trades), [trades])

  // Rules adherence follows the same date filters as every other stat on the page.
  const adherence = useMemo(() => {
    let d = ruleDays
    if (period) d = filterByPeriod(d, period)
    d = filterByDateRange(d, fromDate, toDate)
    return computeAdherence(d, rules, trades)
  }, [ruleDays, rules, trades, period, fromDate, toDate])
  const pretradeStats = useMemo(() => computePretradeStats(trades.map(t => ({ pretrade: t.pretrade ?? null, net_pnl: t.net_pnl }))), [trades])
  const wins = trades.filter(t => (t.net_pnl ?? 0) > 0)
  const losses = trades.filter(t => (t.net_pnl ?? 0) < 0)
  const winRate = trades.length ? ((wins.length / trades.length) * 100).toFixed(1) : '0.0'
  const avgWin = wins.length ? wins.reduce((s, t) => s + t.net_pnl, 0) / wins.length : 0
  const avgLoss = losses.length ? losses.reduce((s, t) => s + t.net_pnl, 0) / losses.length : 0
  const grossProfit = wins.reduce((s, t) => s + t.net_pnl, 0)
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.net_pnl, 0))
  // 0/0 (no wins, no losses) is undefined → NaN → render 'N/A'; wins but no losses → ∞
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : NaN)
  const expectancy = trades.length
    ? trades.reduce((s, t) => s + t.net_pnl, 0) / trades.length
    : 0

  // R-Multiple calculations
  const rMultiples = useMemo(() => {
    return trades
      .filter(t => t.stop_loss && t.entry_price)
      .map(t => {
        const risk = Math.abs(t.entry_price - t.stop_loss!) * (t.exit_qty || 1) * (t.point_value || 1)
        return risk > 0 ? t.net_pnl / risk : 0
      })
  }, [trades])

  const avgR = rMultiples.length ? rMultiples.reduce((s, r) => s + r, 0) / rMultiples.length : 0

  // Streaks
  const { currentStreak, maxWinStreak, maxLossStreak } = useMemo(() => {
    let curWin = 0, curLoss = 0, maxW = 0, maxL = 0
    for (const t of trades) {
      if (t.net_pnl > 0) { curWin++; curLoss = 0; maxW = Math.max(maxW, curWin) }
      else if (t.net_pnl < 0) { curLoss++; curWin = 0; maxL = Math.max(maxL, curLoss) }
      else { curWin = 0; curLoss = 0 }
    }
    const last = trades[trades.length - 1]
    const current = last ? (last.net_pnl > 0 ? curWin : last.net_pnl < 0 ? -curLoss : 0) : 0
    return { currentStreak: current, maxWinStreak: maxW, maxLossStreak: maxL }
  }, [trades])

  // Drawdown — measured in dollars off peak cumulative P&L. There is no account-balance
  // baseline in the data model, so a percentage would be meaningless (a near-zero peak
  // yields absurd %); dollar drawdown is well-defined even for an all-losing account.
  const { maxDrawdown, drawdownData } = useMemo(() => {
    let peak = 0, equity = 0, maxDd = 0
    const data: { date: string; equity: number; drawdown: number }[] = []
    for (const t of trades) {
      equity += t.net_pnl
      peak = Math.max(peak, equity)
      const dd = peak - equity
      maxDd = Math.max(maxDd, dd)
      // Trading day, not the raw calendar date — a Sunday-evening Globex trade
      // belongs on Monday's point, matching the Risk page's equity curve.
      data.push({ date: tradingDate(t.date, t.time), equity: parseFloat(equity.toFixed(2)), drawdown: parseFloat(dd.toFixed(2)) })
    }
    return { maxDrawdown: maxDd, drawdownData: withIndex(data) }
  }, [trades])
  const ddAxis = useMemo(() => dayAxis(drawdownData), [drawdownData])

  // P&L by day of week
  const byDow = useMemo(() => {
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    const map: Record<string, { pnl: number; count: number }> = {}
    for (const t of trades) {
      const dow = days[new Date(t.date + 'T12:00:00').getDay()]
      if (!map[dow]) map[dow] = { pnl: 0, count: 0 }
      map[dow].pnl += t.net_pnl
      map[dow].count++
    }
    return days.map(d => ({ day: d, pnl: parseFloat((map[d]?.pnl ?? 0).toFixed(2)), count: map[d]?.count ?? 0 }))
  }, [trades])

  // Trades by asset type. Pie slices are COUNTS — a signed P&L sum breaks Pie geometry
  // the moment one asset class is net-negative (slices >100% / negative). P&L rides
  // along for the tooltip only.
  const byAsset = useMemo(() => {
    const map: Record<string, { count: number; pnl: number }> = {}
    for (const t of trades) {
      if (!map[t.asset_type]) map[t.asset_type] = { count: 0, pnl: 0 }
      map[t.asset_type].count++
      map[t.asset_type].pnl += t.net_pnl ?? 0
    }
    return Object.entries(map).map(([name, d]) => ({ name, value: d.count, pnl: parseFloat(d.pnl.toFixed(2)) }))
  }, [trades])

  // Monthly P&L
  const monthly = useMemo(() => {
    const map: Record<string, number> = {}
    for (const t of trades) {
      const m = t.date.slice(0, 7)
      map[m] = (map[m] ?? 0) + t.net_pnl
    }
    return Object.entries(map).sort().map(([month, pnl]) => ({ month, pnl: parseFloat(pnl.toFixed(2)) }))
  }, [trades])

  // P&L by session
  const bySession = useMemo(() => {
    const map: Record<string, { pnl: number; count: number; wins: number }> = {}
    for (const t of trades) {
      const s = t.session || 'untagged'
      if (!map[s]) map[s] = { pnl: 0, count: 0, wins: 0 }
      map[s].pnl += t.net_pnl
      map[s].count++
      if (t.net_pnl > 0) map[s].wins++
    }
    // Chronological session order (Asia → NY PM), untagged last.
    const order = (k: string) => { const i = SESSIONS.findIndex(x => x.value === k); return i === -1 ? 99 : i }
    return Object.entries(map).sort(([a], [b]) => order(a) - order(b)).map(([session, d]) => ({
      session: sessionLabel(session),
      pnl: parseFloat(d.pnl.toFixed(2)),
      count: d.count,
      winRate: parseFloat(((d.wins / d.count) * 100).toFixed(1)),
    }))
  }, [trades])

  // P&L by setup tag
  const byTag = useMemo(() => {
    const map: Record<string, { pnl: number; count: number; wins: number }> = {}
    for (const t of trades) {
      if (!t.setup_tags) continue
      const tags = t.setup_tags.split(',').map(s => s.trim()).filter(Boolean)
      for (const tag of tags) {
        if (!map[tag]) map[tag] = { pnl: 0, count: 0, wins: 0 }
        map[tag].pnl += t.net_pnl
        map[tag].count++
        if (t.net_pnl > 0) map[tag].wins++
      }
    }
    return Object.entries(map)
      .map(([tag, d]) => ({
        tag,
        pnl: parseFloat(d.pnl.toFixed(2)),
        count: d.count,
        winRate: parseFloat(((d.wins / d.count) * 100).toFixed(1)),
      }))
      .sort((a, b) => b.pnl - a.pnl)
  }, [trades])

  // Breakdowns by exit reason / playbook / emotion — same filtered `trades` as every
  // other stat. A section is only shown once at least one trade has that field set
  // (otherwise it would be a lone "(none)" row).
  const byExitReason = useMemo(() => breakdownBy(trades, t => t.exit_reason), [trades])
  const byPlaybook = useMemo(() => breakdownBy(trades, t => t.playbook), [trades])
  const byEmotion = useMemo(() => breakdownBy(trades, t => t.emotion), [trades])
  const hasValues = (rows: BreakdownRow[]) => rows.some(r => r.key !== '')
  // News days (FOMC / CPI / NFP, by trading day) vs normal days — lib/marketCalendar.
  const byNewsDay = useMemo(() => newsDayBreakdown(trades, calendar), [trades, calendar])
  const newsDayAvg = useMemo(() => {
    const n = byNewsDay.reduce((s, r) => s + r.count, 0)
    return n ? byNewsDay.reduce((s, r) => s + r.netPnl, 0) / n : 0
  }, [byNewsDay])

  // Behavior patterns (trade order) and mistake costs (Review fields) — same filters.
  const behavior = useMemo(() => computeBehavior(trades), [trades])
  const mistakeStats = useMemo(() => computeMistakeStats(trades), [trades])

  // R-Multiple distribution (histogram)
  const rDistribution = useMemo(() => {
    if (rMultiples.length === 0) return []
    const buckets: Record<string, number> = {}
    for (const r of rMultiples) {
      const bucket = r < -3 ? '<-3R' : r >= 3 ? '3R+' : `${Math.floor(r)}R`
      buckets[bucket] = (buckets[bucket] ?? 0) + 1
    }
    const order = ['<-3R', '-3R', '-2R', '-1R', '0R', '1R', '2R', '3R+']
    return order.filter(k => buckets[k]).map(label => ({ label, count: buckets[label] ?? 0 }))
  }, [rMultiples])

  // Time of day heatmap
  const byHour = useMemo(() => {
    const map: Record<number, { pnl: number; count: number }> = {}
    for (const t of trades) {
      if (!t.time) continue
      const hour = parseInt(t.time.split(':')[0], 10)
      if (!map[hour]) map[hour] = { pnl: 0, count: 0 }
      map[hour].pnl += t.net_pnl
      map[hour].count++
    }
    // All 24 hours — Globex/overnight trades (9pm, 2am) are real trading and must not
    // silently vanish from the chart. Empty hours are still skipped.
    const hours: { hour: string; pnl: number; count: number }[] = []
    for (let h = 0; h < 24; h++) {
      if (map[h]) {
        hours.push({
          hour: h === 0 ? '12am' : h === 12 ? '12pm' : `${h > 12 ? h - 12 : h}${h >= 12 ? 'pm' : 'am'}`,
          pnl: parseFloat(map[h].pnl.toFixed(2)),
          count: map[h].count,
        })
      }
    }
    return hours
  }, [trades])

  // Trade duration
  const durationStats = useMemo(() => {
    const durations: number[] = []
    for (const t of trades) {
      if (!t.time || !t.exit_time) continue
      const [eh, em] = t.time.split(':').map(Number)
      const [xh, xm] = t.exit_time.split(':').map(Number)
      let mins = (xh * 60 + xm) - (eh * 60 + em)
      // Negative means the trade crossed midnight (Globex hold) — wrap, don't drop.
      if (mins < 0) mins += 1440
      if (mins > 0) durations.push(mins)
    }
    if (durations.length === 0) return null
    const avg = durations.reduce((s, d) => s + d, 0) / durations.length
    const shortest = Math.min(...durations)
    const longest = Math.max(...durations)
    return { avg: Math.round(avg), shortest, longest, count: durations.length }
  }, [trades])

  // How far each trade ran for and against you, from the saved prices. Looked up once the
  // page is showing, so Analytics doesn't open any slower for it.
  const [ranges, setRanges] = useState<Map<AnalyticsTrade, TradeRange> | null>(null)
  useEffect(() => {
    let alive = true
    loadRanges(createClient(), allTrades).then(r => { if (alive) setRanges(r) }, () => {})
    return () => { alive = false }
  }, [allTrades])

  // Execution analytics — MAE/MFE, exit efficiency, commission drag.
  // MAE/MFE must be PRICES; a points value typed into those fields (e.g. "20" on a
  // 24,600 futures entry) computes a five-figure fake excursion. Futures never move
  // 25% in a session, so exclude those rows here and tell the user which to fix
  // instead of letting one typo turn Avg MAE into $59,000.
  const { execTrades, suspectMaeMfe } = useMemo(() => {
    let suspect = 0
    const out = withRanges(trades, ranges).map(t => {
      const implausible = (p: number | null) =>
        p != null && t.asset_type === 'futures' && t.entry_price > 0 && Math.abs(p - t.entry_price) / t.entry_price > 0.25
      if (implausible(t.mae_price) || implausible(t.mfe_price)) {
        suspect++
        return { ...t, mae_price: null, mfe_price: null }
      }
      return t
    })
    return { execTrades: out, suspectMaeMfe: suspect }
  }, [trades, ranges])
  const byHand = useMemo(() => handClosed(execTrades), [execTrades])
  const execStats = useMemo(() => computeExecutionStats(execTrades as unknown as ExecutionTrade[]), [execTrades])
  const commissionDrag = useMemo(() => computeCommissionDrag(trades as unknown as ExecutionTrade[]), [trades])

  // Sign BEFORE the $ — `$-152.50` reads as garbage; match ReviewClient's formatter.
  const fmt = signedUsd
  const tooltipStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }

  // Sections that need data most trades don't have yet stay hidden until there's
  // enough of it (a card at the bottom says what unlocks each) instead of showing
  // "N/A" or a 1-trade breakdown.
  const showR = rMultiples.length >= MIN_SAMPLE
  const showDuration = !!durationStats && durationStats.count >= MIN_SAMPLE
  const tagRows = byTag.filter(t => t.count >= MIN_TAG_TRADES)
  const showAsset = byAsset.length > 1
  const locked = [
    !showR && { what: 'R-multiples', how: 'add the stop loss to your trades (Stop Loss in the trade form)' },
    !showDuration && { what: 'Hold time', how: 'trades need an exit time; most imported trades don’t have one yet' },
    mistakeStats.reviewed === 0 && { what: 'What each mistake costs', how: 'fill in a trade’s Review section (mistakes, followed your plan)' },
    tagRows.length === 0 && { what: 'P&L by setup tag', how: `tag ${MIN_TAG_TRADES} or more trades with the same setup` },
  ].filter((x): x is { what: string; how: string } => !!x)
  // Cap the scatter — a Cell per point at thousands of trades makes the page crawl.
  const scatterPoints = execStats.perTrade.length > 500 ? execStats.perTrade.slice(-500) : execStats.perTrade

  // Empty states — placed AFTER all hooks so hook order is stable across renders
  // (Rules of Hooks). Truly-no-trades hides the filters; an empty RANGE keeps them
  // visible so the user can widen the range they just narrowed.
  if (allTrades.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-96 text-center">
        <h2 className="text-xl font-semibold mb-2">No trades yet</h2>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Add trades to see detailed analytics, charts, and performance breakdowns.
        </p>
      </div>
    )
  }

  const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }
  const filterBar = (
    <div className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <div className="flex flex-wrap gap-4 items-end">
        <div className="space-y-1.5">
          <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Period</label>
          <div className="flex gap-1">
            {PERIODS.map(p => (
              <button key={p} onClick={() => setPeriod(period === p ? null : p)}
                className="px-3 py-1.5 rounded-lg text-sm transition-colors"
                style={{ background: period === p ? 'var(--accent)' : 'var(--bg)', color: period === p ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                {p}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>From</label>
          <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="px-3 py-1.5 text-sm" style={inputStyle} />
        </div>
        <div className="space-y-1.5">
          <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>To</label>
          <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="px-3 py-1.5 text-sm" style={inputStyle} />
        </div>
        {filtersActive && (
          <button onClick={() => { setPeriod(null); setFromDate(''); setToDate('') }}
            className="px-3 py-1.5 rounded-lg text-sm" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            Clear
          </button>
        )}
        <span className="text-xs ml-auto pb-2" style={{ color: 'var(--text-muted)' }}>
          {filtersActive ? `${trades.length} of ${allTrades.length} trades` : `${allTrades.length} trades · all time`}
        </span>
        <Link href="/analytics/compare" className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm"
          style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
          <GitCompareArrows size={14} /> Compare ranges
        </Link>
      </div>
    </div>
  )

  if (trades.length === 0) {
    return (
      <div className="space-y-6">
        {filterBar}
        <div className="rounded-xl p-10 text-center" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <p className="font-semibold mb-1">No trades in this range</p>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Widen the dates or clear the filters to see your stats.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {filterBar}

      {/* Key metrics - row 1 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Win Rate', value: `${winRate}%`, color: parseFloat(winRate) >= 50 ? 'var(--green)' : 'var(--red)' },
          { label: 'Profit Factor', value: Number.isNaN(profitFactor) ? 'N/A' : isFinite(profitFactor) ? profitFactor.toFixed(2) : '∞' },
          { label: 'Expectancy', value: fmt(expectancy), color: expectancy >= 0 ? 'var(--green)' : 'var(--red)' },
          { label: 'Max Drawdown', value: negUsd(maxDrawdown), color: 'var(--red)' },
        ].map(s => (
          <div key={s.label} className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{s.label}</p>
            <p className="text-2xl font-semibold" style={{ color: s.color ?? 'var(--text)' }}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Key metrics - row 2 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Avg Win', value: fmt(avgWin), color: 'var(--green)' },
          { label: 'Avg Loss', value: fmt(avgLoss), color: 'var(--red)' },
          showR
            ? { label: 'Avg R-Multiple', value: `${avgR >= 0 ? '+' : ''}${avgR.toFixed(2)}R`, color: avgR >= 0 ? 'var(--green)' : 'var(--red)' }
            : { label: 'Payoff', value: avgLoss !== 0 ? `${(avgWin / Math.abs(avgLoss)).toFixed(2)} : 1` : '—', sub: 'Avg win ÷ avg loss', color: avgLoss !== 0 && avgWin >= Math.abs(avgLoss) ? 'var(--green)' : 'var(--red)' },
          { label: 'Streaks', value: currentStreak > 0 ? `${currentStreak}W` : currentStreak < 0 ? `${Math.abs(currentStreak)}L` : '0', sub: `Best: ${maxWinStreak}W / Worst: ${maxLossStreak}L`, color: currentStreak > 0 ? 'var(--green)' : currentStreak < 0 ? 'var(--red)' : 'var(--text)' },
        ].map(s => (
          <div key={s.label} className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{s.label}</p>
            <p className="text-2xl font-semibold" style={{ color: s.color ?? 'var(--text)' }}>{s.value}</p>
            {'sub' in s && s.sub && <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{s.sub}</p>}
          </div>
        ))}
      </div>

      {/* Coach insights for the range shown, biggest money first */}
      <InsightsCard insights={insights}
        subtitle={`${filtersActive ? 'This range' : 'All time'} · ranked by the money involved · computed from your trades, nothing is guessed`}>
        {coachRange && <AiCoach key={`${coachRange.from}|${coachRange.to}`} from={coachRange.from} to={coachRange.to} />}
      </InsightsCard>

      {/* Duration stats */}
      {showDuration && durationStats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Avg Duration', value: `${durationStats.avg}m` },
            { label: 'Shortest', value: `${durationStats.shortest}m` },
            { label: 'Longest', value: `${durationStats.longest}m` },
            { label: 'Trades w/ Duration', value: String(durationStats.count) },
          ].map(s => (
            <div key={s.label} className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
              <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{s.label}</p>
              <p className="text-2xl font-semibold">{s.value}</p>
            </div>
          ))}
        </div>
      )}

      <BehaviorPatterns stats={behavior} />

      {mistakeStats.reviewed > 0 && <MistakeCosts stats={mistakeStats} />}

      {/* Commission / slippage drag — always available (uses fees) */}
      <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <h3 className="text-sm font-semibold mb-4">Commission Drag</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Total Fees', value: negUsd(commissionDrag.totalFees), color: 'var(--red)' },
            { label: 'Gross P&L', value: fmt(commissionDrag.grossPnl), color: commissionDrag.grossPnl >= 0 ? 'var(--green)' : 'var(--red)' },
            { label: 'Fees / Contract', value: commissionDrag.feesPerContract != null ? usd(commissionDrag.feesPerContract) : 'N/A' },
            { label: 'Drag on Gross', value: commissionDrag.dragPct != null && commissionDrag.grossPnl > 0 ? `${(commissionDrag.dragPct * 100).toFixed(1)}%` : 'N/A', color: 'var(--yellow)' },
          ].map(s => (
            <div key={s.label} className="rounded-lg p-4" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
              <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{s.label}</p>
              <p className="text-xl font-semibold" style={{ color: s.color ?? 'var(--text)' }}>{s.value}</p>
            </div>
          ))}
        </div>
        <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
          {commissionDrag.grossPnl > 0 && commissionDrag.dragPct != null
            ? `Fees consumed ${(commissionDrag.dragPct * 100).toFixed(1)}% of your gross P&L across ${commissionDrag.contracts} contracts.`
            : `Fees added ${negUsd(commissionDrag.totalFees)} on top of a gross P&L of ${fmt(commissionDrag.grossPnl)} across ${commissionDrag.contracts} contracts.`}
        </p>
      </div>

      {/* Execution quality — MAE / MFE / exit efficiency (needs MAE/MFE data) */}
      {(execStats.count > 0 || suspectMaeMfe > 0) && (
        <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold">How far your trades ran</h3>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{execStats.count} of {trades.length} trades, from the saved 1-minute prices</span>
          </div>
          {suspectMaeMfe > 0 && (
            <p className="text-xs mb-4 px-3 py-2 rounded-lg" style={{ background: 'color-mix(in srgb, var(--yellow) 10%, transparent)', border: '1px solid var(--yellow)', color: 'var(--yellow)' }}>
              {suspectMaeMfe} trade{suspectMaeMfe > 1 ? 's' : ''} excluded — the MAE/MFE value looks like points, not a price
              (e.g. &quot;20&quot; instead of &quot;24,580&quot;). Edit those trades and enter the actual worst/best <em>price</em> reached.
            </p>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
            {[
              { label: 'Up at best', value: usd(execStats.avgMfe), color: 'var(--green)', sub: 'average per trade (MFE)' },
              { label: 'Down at worst', value: usd(execStats.avgMae), color: 'var(--red)', sub: 'average per trade (MAE)' },
              { label: 'Kept', value: execStats.exitEfficiency != null ? `${(execStats.exitEfficiency * 100).toFixed(0)}%` : 'N/A', sub: 'of the best point, on average' },
              { label: 'Best ÷ worst', value: execStats.edgeRatio != null ? `${execStats.edgeRatio.toFixed(2)}×` : 'N/A', sub: 'above 1 is good' },
            ].map(s => (
              <div key={s.label} className="rounded-lg p-4" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{s.label}</p>
                <p className="text-xl font-semibold" style={{ color: s.color ?? 'var(--text)' }}>{s.value}</p>
                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{s.sub}</p>
              </div>
            ))}
          </div>
          {byHand && <HandClosedTrades stats={byHand} />}
          {/* MAE vs MFE scatter — points above the diagonal had more room in favor than against */}
          <ResponsiveContainer width="100%" height={240}>
            <ScatterChart margin={{ top: 8, right: 16, bottom: 16, left: 8 }}>
              <XAxis type="number" dataKey="mae" name="mae" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} tickFormatter={axisUsd} />
              <YAxis type="number" dataKey="mfe" name="mfe" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={55} tickFormatter={axisUsd} />
              <ZAxis range={[50, 50]} />
              <Tooltip contentStyle={tooltipStyle} cursor={{ strokeDasharray: '3 3' }} formatter={(v, name) => [usd(Number(v)), name === 'mae' ? 'Down at worst' : 'Up at best']} />
              {/* MFE = MAE diagonal — the caption tells the user to read points against
                  this line, so it has to actually exist on the chart. */}
              {(() => {
                const m = Math.max(...scatterPoints.map(p => Math.max(p.mae, p.mfe)), 1)
                return <ReferenceLine segment={[{ x: 0, y: 0 }, { x: m, y: m }]} stroke="var(--text-muted)" strokeDasharray="4 4" ifOverflow="hidden" />
              })()}
              <Scatter data={scatterPoints} fill="var(--blue)">
                {scatterPoints.map((p, i) => <Cell key={i} fill={p.win ? 'var(--green)' : 'var(--red)'} />)}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
          <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
            Each dot is a trade: further right means it went further against you, higher means it ran further your way.
            Green = winner, red = loser. The dots need an exact entry and exit time, so older trades aren&apos;t here.
          </p>
        </div>
      )}

      {/* Monthly P&L bar chart */}
      <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <h3 className="text-sm font-semibold mb-4">Monthly P&L</h3>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={monthly}>
            <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} tickFormatter={axisUsd} />
            <Tooltip contentStyle={tooltipStyle} formatter={(v) => [fmt(Number(v)), 'Net P&L']} />
            <Bar dataKey="pnl" radius={[4, 4, 0, 0]}>
              {monthly.map((entry, i) => (
                <Cell key={i} fill={entry.pnl >= 0 ? 'var(--green)' : 'var(--red)'} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Equity Curve + Drawdown */}
      <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <h3 className="text-sm font-semibold mb-4">Equity Curve & Drawdown</h3>
        <ResponsiveContainer width="100%" height={220}>
          <AreaChart data={drawdownData}>
            <defs>
              <linearGradient id="eqGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--green)" stopOpacity={0.15} />
                <stop offset="95%" stopColor="var(--green)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <XAxis {...ddAxis.xAxis} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={60} tickFormatter={axisUsd} />
            <Tooltip contentStyle={tooltipStyle} labelFormatter={ddAxis.label} formatter={(v, name) => [usd(Number(v)), name === 'equity' ? 'Equity' : 'Drawdown']} />
            <Area type="monotone" dataKey="equity" stroke="var(--green)" strokeWidth={2} fill="url(#eqGrad)" />
          </AreaChart>
        </ResponsiveContainer>
        <ResponsiveContainer width="100%" height={80}>
          <AreaChart data={drawdownData}>
            <defs>
              <linearGradient id="ddGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--red)" stopOpacity={0.3} />
                <stop offset="95%" stopColor="var(--red)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <XAxis {...ddAxis.xAxis} hide />
            <YAxis tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={60} reversed tickFormatter={axisUsd} />
            <Area type="monotone" dataKey="drawdown" stroke="var(--red)" strokeWidth={1.5} fill="url(#ddGrad)" />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <div className={`grid grid-cols-1 ${showAsset ? 'lg:grid-cols-2' : ''} gap-6`}>
        {/* P&L by day of week */}
        <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <h3 className="text-sm font-semibold mb-4">P&L by Day of Week</h3>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={byDow}>
              <XAxis dataKey="day" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} tickFormatter={axisUsd} width={55} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v, _, entry) => [`${fmt(Number(v))} (${(entry as unknown as { payload: { count: number } }).payload.count} trades)`, 'Net P&L']} />
              <Bar dataKey="pnl" radius={[4, 4, 0, 0]}>
                {byDow.map((entry, i) => (
                  <Cell key={i} fill={entry.pnl >= 0 ? 'var(--green)' : 'var(--red)'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* P&L by asset type — only when there's more than one */}
        {showAsset && <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <h3 className="text-sm font-semibold mb-4">Trades by Asset Type</h3>
          <ResponsiveContainer width="100%" height={200}>
            <PieChart>
              <Pie data={byAsset} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={75} label={({ name, percent }) => `${name} ${((percent ?? 0) * 100).toFixed(0)}%`} labelLine={false}>
                {byAsset.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} formatter={(v, _n, entry) => [`${v} trades (${fmt((entry as unknown as { payload: { pnl: number } }).payload.pnl)})`, 'Count']} />
            </PieChart>
          </ResponsiveContainer>
        </div>}
      </div>

      {/* P&L by Session */}
      {bySession.length > 0 && bySession.some(s => s.session !== 'Untagged') && (
        <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <h3 className="text-sm font-semibold mb-4">P&L by Session</h3>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={bySession}>
                <XAxis dataKey="session" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} tickFormatter={axisUsd} width={55} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v, _, entry) => { const p = (entry as unknown as { payload: { count: number; winRate: number } }).payload; return [`${fmt(Number(v))} (${p.count} trades, ${p.winRate}% WR)`, 'Net P&L'] }} />
                <Bar dataKey="pnl" radius={[4, 4, 0, 0]}>
                  {bySession.map((entry, i) => (
                    <Cell key={i} fill={entry.pnl >= 0 ? 'var(--green)' : 'var(--red)'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
            <div className="space-y-2">
              {bySession.map(s => (
                <div key={s.session} className="flex items-center justify-between px-4 py-2.5 rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                  <div>
                    <p className="text-sm font-semibold">{s.session}</p>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{s.count} trades</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold" style={{ color: s.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(s.pnl)}</p>
                    <p className="text-xs" style={{ color: s.winRate >= 50 ? 'var(--green)' : 'var(--red)' }}>{s.winRate}% WR</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Time of Day P&L */}
      {byHour.length > 0 && (
        <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <h3 className="text-sm font-semibold mb-4">P&L by Time of Day</h3>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={byHour}>
              <XAxis dataKey="hour" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} tickFormatter={axisUsd} width={55} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v, _, entry) => [`${fmt(Number(v))} (${(entry as unknown as { payload: { count: number } }).payload.count} trades)`, 'Net P&L']} />
              <Bar dataKey="pnl" radius={[4, 4, 0, 0]}>
                {byHour.map((entry, i) => (
                  <Cell key={i} fill={entry.pnl >= 0 ? 'var(--green)' : 'var(--red)'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* R-Multiple Distribution */}
      {rDistribution.length > 0 && (
        <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <h3 className="text-sm font-semibold mb-4">R-Multiple Distribution</h3>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={rDistribution}>
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v) => [`${v} trades`, 'Count']} />
              <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                {rDistribution.map((entry, i) => (
                  <Cell key={i} fill={entry.label.startsWith('-') || entry.label.startsWith('<') ? 'var(--red)' : 'var(--green)'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* P&L by Setup Tag */}
      {tagRows.length > 0 && (
        <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <h3 className="text-sm font-semibold mb-4">P&L by Setup Tag</h3>
          <div className="space-y-2">
            {tagRows.map(t => {
              const maxPnl = Math.max(...tagRows.map(x => Math.abs(x.pnl)), 1)
              const width = Math.min(Math.abs(t.pnl) / maxPnl * 100, 100)
              return (
                <div key={t.tag} className="flex items-center gap-3">
                  <span className="text-sm w-40 truncate shrink-0">{t.tag}</span>
                  <div className="flex-1 h-7 rounded relative" style={{ background: 'var(--bg)' }}>
                    <div
                      className="absolute top-0 h-full rounded"
                      style={{
                        width: `${width}%`,
                        background: t.pnl >= 0 ? 'color-mix(in srgb, var(--green) 25%, transparent)' : 'color-mix(in srgb, var(--red) 25%, transparent)',
                        left: t.pnl >= 0 ? 0 : undefined,
                        right: t.pnl < 0 ? 0 : undefined,
                      }}
                    />
                    <div className="absolute inset-0 flex items-center px-2 justify-between">
                      <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{t.count} trades ({t.winRate}% WR)</span>
                      <span className="text-xs font-semibold" style={{ color: t.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(t.pnl)}</span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {hasValues(byExitReason) && <BreakdownTable title="P&L by Exit Reason" rows={byExitReason} />}
      {hasValues(byPlaybook) && <BreakdownTable title="P&L by Playbook" rows={byPlaybook} />}
      {hasValues(byEmotion) && <BreakdownTable title="P&L by Emotion" rows={byEmotion} labelFor={r => EMOTION_LABELS[r.key] ?? r.label} />}
      {byNewsDay.some(r => r.key !== 'normal') && (
        <BreakdownTable title="P&L on News Days" rows={byNewsDay} valueHeader="Day" compareTo={newsDayAvg}
          note={`FOMC, CPI and jobs-report days by trading day. The calendar covers ${coverageText(calendar)} and fills in as each week's releases are published; trades on days it doesn't cover aren't counted here.`} />
      )}

      <PretradeResults stats={pretradeStats} />

      <RulesAdherence stats={adherence} hasRules={rules.length > 0} />

      <Combinations trades={trades} calendar={calendar} />

      {byRating.length > 0 && (
        <BreakdownTable title="P&L by Rating" rows={byRating} valueHeader="Execution rating" compareTo={expectancy}
          note="Your 1–5★ rating of how well each trade was executed. If good execution pays, the top rows should be the green ones." />
      )}

      {locked.length > 0 && (
        <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <h3 className="text-sm font-semibold mb-1">More analysis as you log more</h3>
          <p className="text-xs mb-3" style={{ color: 'var(--text-muted)' }}>These sections appear once enough of the trades shown have the data.</p>
          <ul className="space-y-1.5 text-sm">
            {locked.map(l => (
              <li key={l.what}><span className="font-medium">{l.what}</span><span style={{ color: 'var(--text-muted)' }}>: {l.how}</span></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
