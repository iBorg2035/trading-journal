'use client'

import { dayAxis, withIndex } from '@/lib/chartAxis'
import { axisUsd, negUsd, signedUsd, tradeTimes, usd } from '@/lib/format'
import { useState, useMemo } from 'react'
import { BarChart2 } from 'lucide-react'
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'
import TradeModal from '@/components/TradeModal'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { PERIODS, filterByPeriod, filterByDateRange, type Period } from '@/lib/periods'
import { tradingDate } from '@/lib/risk'
import GoalsCard from '@/components/GoalsCard'
import InsightsCard from '@/components/InsightsCard'
import ShareImageButton from '@/components/ShareImageButton'
import { computeInsights, topInsights } from '@/lib/insights'
import type { MarketCalendar } from '@/lib/marketCalendar'
import RuleBreaksCard from '@/components/RuleBreaksCard'
import { checkRules, summarizeBreaks, describeRules, type RuleCheck } from '@/lib/planRules'
import type { Goal, GoalPeriod } from '@/lib/goals'

interface DashboardTrade {
  id: string
  date: string
  time: string | null
  symbol: string
  asset_type: string
  side: string
  net_pnl: number
  gross_pnl: number
  fees: number
  entry_price: number
  stop_loss: number | null
  exit_qty: number
  entry_qty?: number // rule checks: max contracts
  point_value: number
  created_at: string
  account_id: string | null
  exit_time: string | null
  session: string | null
  playbook: string | null
  emotion: string | null
  setup_tags: string | null
  // From later migrations — absent until they run.
  mistakes?: string[] | null
  followed_plan?: boolean | null
  rating?: number | null
}

export interface DashboardGoals {
  scope: string
  scopeLabel: string
  initial: Partial<Record<GoalPeriod, Goal>>
  unavailable: boolean
  error: string | null
}

const PERIOD_LABEL: Record<Period, string> = { Today: 'Today', Week: 'This week', Month: 'This month', YTD: 'Year to date' }

function StatCard({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  const defaultColor = value.startsWith('+') ? 'var(--green)' : value.startsWith('-') ? 'var(--red)' : 'var(--text)'
  return (
    <div className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <p className="text-xs uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>{label}</p>
      <p className="text-2xl font-semibold" style={{ color: color ?? defaultColor }}>{value}</p>
      {sub && <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{sub}</p>}
    </div>
  )
}

export default function DashboardClient({ trades: allTrades, userId, goals, today, ruleCheck, calendar }: {
  trades: DashboardTrade[]
  userId?: string
  goals?: DashboardGoals
  today?: string // ET trading day from the server (hydration-safe goal progress)
  ruleCheck?: RuleCheck // plan rules + account limits (lib/planRules)
  calendar: MarketCalendar // FOMC / CPI / NFP days for the insights (server-loaded)
}) {
  const [showModal, setShowModal] = useState(false)
  const [period, setPeriod] = useState<Period | null>(null)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const router = useRouter()

  // Every stat, the equity curve, and Recent Trades read this filtered view — the
  // variable keeps the name `trades` so all downstream code picks it up unchanged.
  const trades = useMemo(() => {
    let t = allTrades
    if (period) t = filterByPeriod(t, period)
    t = filterByDateRange(t, fromDate, toDate)
    return t
  }, [allTrades, period, fromDate, toDate])
  const filtersActive = period !== null || fromDate !== '' || toDate !== ''
  // What the filtered view covers, in words (share image + insights subtitle).
  const rangeLabel = [
    period ? PERIOD_LABEL[period] : '',
    fromDate || toDate ? `${fromDate || '…'} – ${toDate || '…'}` : '',
  ].filter(Boolean).join(', ') || 'All time'
  const insights = useMemo(() => topInsights(computeInsights(trades, { calendar })), [trades, calendar])

  // Rule breaks: checked over every loaded trade (a day's sequence ignores the
  // filter), summarized for the range shown. "See these trades" opens the same
  // trading days on the Trades page — every filter here is one contiguous range.
  const breaks = useMemo(() => checkRules(allTrades, ruleCheck?.rules ?? null, ruleCheck?.limits ?? {}), [allTrades, ruleCheck])
  const ruleSummary = useMemo(() => summarizeBreaks(trades, breaks), [trades, breaks])
  const rulesText = useMemo(() => (ruleCheck ? describeRules(ruleCheck.rules, ruleCheck.limits) : []), [ruleCheck])
  const ruleScope = fromDate || toDate ? 'in this range'
    : period === 'Today' ? 'today' : period === 'Week' ? 'this week' : period === 'Month' ? 'this month' : period === 'YTD' ? 'this year' : ''
  const ruleHref = useMemo(() => {
    if (!filtersActive || trades.length === 0) return '/trades?rule=any'
    let from = '', to = ''
    for (const t of trades) {
      const d = tradingDate(t.date, t.time)
      if (!from || d < from) from = d
      if (!to || d > to) to = d
    }
    return `/trades?rule=any&from=${from}&to=${to}`
  }, [trades, filtersActive])

  const netPnl = trades.reduce((s, t) => s + (t.net_pnl ?? 0), 0)
  const grossPnl = trades.reduce((s, t) => s + (t.gross_pnl ?? 0), 0)
  const fees = trades.reduce((s, t) => s + (t.fees ?? 0), 0)
  const wins = trades.filter(t => (t.net_pnl ?? 0) > 0).length
  const winRate = trades.length ? ((wins / trades.length) * 100).toFixed(1) : '0.0'

  // Expectancy tiles — the numbers prop-eval traders actually manage to.
  const winners = trades.filter(t => (t.net_pnl ?? 0) > 0)
  const losers = trades.filter(t => (t.net_pnl ?? 0) < 0)
  const grossProfit = winners.reduce((s, t) => s + (t.net_pnl ?? 0), 0)
  const grossLoss = Math.abs(losers.reduce((s, t) => s + (t.net_pnl ?? 0), 0))
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : NaN)
  const expectancy = trades.length ? netPnl / trades.length : 0
  const avgWin = winners.length ? grossProfit / winners.length : 0
  const avgLoss = losers.length ? grossLoss / losers.length : 0

  // Chronological order with a deterministic tiebreaker so streaks/equity reflect true
  // intraday sequence and stay stable across reloads (date is only day-granularity).
  const sortKey = (t: DashboardTrade) => `${t.date} ${t.time ?? '00:00:00'} ${t.created_at ?? ''}`
  const sorted = useMemo(() => [...trades].sort((a, b) => sortKey(a).localeCompare(sortKey(b))), [trades])

  // Streak
  const currentStreak = useMemo(() => {
    let w = 0, l = 0
    for (const t of sorted) {
      // Null P&L (imported/legacy rows) is unknown, not breakeven — skip it rather
      // than zeroing a live streak.
      if (t.net_pnl == null) continue
      if (t.net_pnl > 0) { w++; l = 0 }
      else if (t.net_pnl < 0) { l++; w = 0 }
      else { w = 0; l = 0 }
    }
    return w > 0 ? w : l > 0 ? -l : 0
  }, [sorted])

  // Avg R-Multiple
  const avgR = useMemo(() => {
    const rTrades = sorted.filter(t => t.stop_loss && t.entry_price)
    if (rTrades.length === 0) return null
    const total = rTrades.reduce((s, t) => {
      const risk = Math.abs(t.entry_price - t.stop_loss!) * (t.exit_qty || 1) * (t.point_value || 1)
      return s + (risk > 0 ? t.net_pnl / risk : 0)
    }, 0)
    return total / rTrades.length
  }, [sorted])

  // Best / Worst trade
  const bestTrade = useMemo(() => sorted.reduce((b, t) => t.net_pnl > (b?.net_pnl ?? -Infinity) ? t : b, sorted[0]), [sorted])
  const worstTrade = useMemo(() => sorted.reduce((w, t) => t.net_pnl < (w?.net_pnl ?? Infinity) ? t : w, sorted[0]), [sorted])

  // Equity curve — build with a for-loop so the running total is reassigned in the
  // same scope (not captured+mutated by a nested .map closure, which the compiler flags).
  // Max drawdown (dollars off peak) falls out of the same walk.
  const { equityData, maxDrawdown } = useMemo(() => {
    const out: { date: string; equity: number }[] = []
    let acc = 0, peak = 0, maxDd = 0
    for (const t of sorted) {
      acc += t.net_pnl ?? 0
      peak = Math.max(peak, acc)
      maxDd = Math.max(maxDd, peak - acc)
      out.push({ date: t.date, equity: parseFloat(acc.toFixed(2)) })
    }
    return { equityData: withIndex(out), maxDrawdown: maxDd }
  }, [sorted])
  const eqAxis = useMemo(() => dayAxis(equityData), [equityData])

  const fmt = signedUsd

  if (allTrades.length === 0) {
    return (
      <>
        <div className="flex flex-col items-center justify-center h-full min-h-96 text-center">
          <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <BarChart2 size={28} style={{ color: 'var(--accent)' }} />
          </div>
          <h2 className="text-xl font-semibold mb-2">No trades yet</h2>
          <p className="text-sm mb-6" style={{ color: 'var(--text-muted)' }}>
            Start by adding your first trade to see performance<br />metrics, equity curves, and insights about your trading.
          </p>
          <button
            onClick={() => setShowModal(true)}
            className="px-6 py-2.5 rounded-lg text-sm font-semibold"
            style={{ background: 'var(--accent)', color: '#000' }}
          >
            Add First Trade
          </button>
        </div>
        {showModal && <TradeModal onClose={() => setShowModal(false)} onSaved={() => router.refresh()} />}
      </>
    )
  }

  const filterBar = (
    <div className="rounded-xl p-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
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
          <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="px-3 py-1.5 text-sm rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
        </div>
        <div className="space-y-1.5">
          <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>To</label>
          <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="px-3 py-1.5 text-sm rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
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
        {trades.length > 0 && <ShareImageButton trades={trades} label={rangeLabel} />}
      </div>
    </div>
  )

  if (trades.length === 0) {
    return (
      <div className="space-y-6">
        {filterBar}
        <div className="rounded-xl p-10 text-center" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <p className="font-semibold mb-1">No trades in this range</p>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Widen the dates or clear the filters.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {filterBar}

      {/* Stats row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard label="Trades" value={String(trades.length)} color="var(--text)" />
        <StatCard label="Net P&L" value={fmt(netPnl)} />
        <StatCard label="Gross P&L" value={fmt(grossPnl)} />
        <StatCard label="Fees" value={negUsd(fees)} color="var(--red)" />
        <StatCard label="Win Rate" value={`${winRate}%`} color={parseFloat(winRate) >= 50 ? 'var(--green)' : parseFloat(winRate) > 0 ? 'var(--red)' : 'var(--text)'} />
      </div>

      {/* Extended stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Current Streak"
          value={currentStreak > 0 ? `${currentStreak}W` : currentStreak < 0 ? `${Math.abs(currentStreak)}L` : '0'}
          color={currentStreak > 0 ? 'var(--green)' : currentStreak < 0 ? 'var(--red)' : 'var(--text)'}
        />
        <StatCard
          label="Avg R-Multiple"
          value={avgR !== null ? `${avgR >= 0 ? '+' : ''}${avgR.toFixed(2)}R` : 'N/A'}
          color={avgR !== null ? (avgR >= 0 ? 'var(--green)' : 'var(--red)') : 'var(--text)'}
        />
        <StatCard
          label="Best Trade"
          value={bestTrade ? fmt(bestTrade.net_pnl) : 'N/A'}
          sub={bestTrade ? `${bestTrade.symbol} ${bestTrade.date}` : undefined}
          color="var(--green)"
        />
        <StatCard
          label="Worst Trade"
          value={worstTrade ? fmt(worstTrade.net_pnl) : 'N/A'}
          sub={worstTrade ? `${worstTrade.symbol} ${worstTrade.date}` : undefined}
          color="var(--red)"
        />
      </div>

      {/* Expectancy row — the numbers a prop-eval trader actually manages to */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Profit Factor"
          value={Number.isNaN(profitFactor) ? 'N/A' : isFinite(profitFactor) ? profitFactor.toFixed(2) : '∞'}
          color={Number.isNaN(profitFactor) ? 'var(--text)' : profitFactor >= 1 ? 'var(--green)' : 'var(--red)'}
        />
        <StatCard
          label="Expectancy / Trade"
          value={fmt(expectancy)}
        />
        <StatCard
          label="Avg Win / Avg Loss"
          value={`${fmt(avgWin)} / ${negUsd(avgLoss)}`}
          sub={avgLoss > 0 ? `${(avgWin / avgLoss).toFixed(2)}:1 payoff` : undefined}
          color="var(--text)"
        />
        <StatCard label="Max Drawdown" value={negUsd(maxDrawdown)} color="var(--red)" />
      </div>

      {/* Goals (this week / month, whatever the filter) and the coach's top insights
          for the range shown. */}
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        {goals && userId && today && (
          goals.error
            ? <div className="rounded-xl p-6 text-sm" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--red)' }}>Could not load your goals: {goals.error}</div>
            : <GoalsCard userId={userId} scope={goals.scope} scopeLabel={goals.scopeLabel} initialGoals={goals.initial}
                trades={allTrades} today={today} unavailable={goals.unavailable} />
        )}
        <InsightsCard insights={insights} subtitle={`${rangeLabel} · biggest money first`}>
          <Link href="/analytics" className="inline-block text-xs underline mt-4" style={{ color: 'var(--text-muted)' }}>All insights and combinations in Analytics</Link>
        </InsightsCard>
      </div>

      {/* Trades that broke a rule the journal checks (Trading Plan + account limits). */}
      {rulesText.length > 0 && <RuleBreaksCard summary={ruleSummary} rulesText={rulesText} scope={ruleScope} href={ruleHref} />}

      {/* Equity curve */}
      <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <h3 className="text-sm font-semibold mb-4">Equity Curve</h3>
        <ResponsiveContainer width="100%" height={220}>
          <AreaChart data={equityData}>
            <defs>
              <linearGradient id="eq" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--green)" stopOpacity={0.15} />
                <stop offset="95%" stopColor="var(--green)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <XAxis {...eqAxis.xAxis} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={60} tickFormatter={axisUsd} />
            <Tooltip
              labelFormatter={eqAxis.label}
              contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
              formatter={(v) => [usd(Number(v)), 'Equity']}
            />
            <Area type="monotone" dataKey="equity" stroke="var(--green)" strokeWidth={2} fill="url(#eq)" />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      {/* Recent trades */}
      <div className="rounded-xl overflow-hidden" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
          <h3 className="text-sm font-semibold">Recent Trades</h3>
        </div>
        {/* Scrolls sideways inside the card on narrow screens, never the page. */}
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)' }}>
              {['Date', 'Time', 'Symbol', 'Type', 'Side', 'Net P&L', 'Result'].map(h => (
                <th key={h} className="px-6 py-3 text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {trades.slice(0, 10).map(t => {
              const pnl = t.net_pnl ?? 0
              const win = pnl > 0
              const be = pnl === 0
              // Trading day (Trades' From/To filter is trading-day based too).
              const td = tradingDate(t.date, t.time)
              return (
                // Opens the Trades log for this trade's day — same link the Calendar uses.
                <tr key={t.id} style={{ borderBottom: '1px solid var(--border)', cursor: 'pointer' }} className="hover:opacity-80 transition-opacity"
                  title={`View trades on ${td}`} role="link" tabIndex={0}
                  onClick={() => router.push(`/trades?from=${td}&to=${td}`)}
                  onKeyDown={e => { if (e.key === 'Enter') router.push(`/trades?from=${td}&to=${td}`) }}>
                  <td className="px-6 py-3 whitespace-nowrap">{t.date}</td>
                  <td className="px-6 py-3 whitespace-nowrap tabular-nums" style={{ color: 'var(--text-muted)' }}>{tradeTimes(t.time, t.exit_time)}</td>
                  <td className="px-6 py-3 font-semibold">{t.symbol}</td>
                  <td className="px-6 py-3 capitalize" style={{ color: 'var(--text-muted)' }}>{t.asset_type}</td>
                  <td className="px-6 py-3 capitalize" style={{ color: t.side === 'long' ? 'var(--green)' : 'var(--red)' }}>{t.side}</td>
                  <td className="px-6 py-3 font-semibold" style={{ color: win ? 'var(--green)' : be ? 'var(--text)' : 'var(--red)' }}>{fmt(pnl)}</td>
                  <td className="px-6 py-3">
                    <span className="px-2 py-0.5 rounded text-xs font-semibold" style={{ background: win ? 'var(--green-bg)' : be ? 'var(--bg-hover)' : 'var(--red-bg)', color: win ? 'var(--green)' : be ? 'var(--text)' : 'var(--red)' }}>
                      {win ? 'WIN' : be ? 'BE' : 'LOSS'}
                    </span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  )
}
