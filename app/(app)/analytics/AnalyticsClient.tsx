'use client'

import { useMemo } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend,
} from 'recharts'
interface AnalyticsTrade {
  date: string
  net_pnl: number
  gross_pnl: number
  fees: number
  asset_type: string
  side: string
  symbol: string
}

const COLORS = ['#4ade80', '#f87171', '#facc15', '#60a5fa', '#c084fc']

export default function AnalyticsClient({ trades }: { trades: AnalyticsTrade[] }) {
  if (trades.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-96 text-center">
        <h2 className="text-xl font-semibold mb-2">No trades yet</h2>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Add trades to see detailed analytics, charts, and performance breakdowns.
        </p>
      </div>
    )
  }

  const wins = trades.filter(t => (t.net_pnl ?? 0) > 0)
  const losses = trades.filter(t => (t.net_pnl ?? 0) < 0)
  const winRate = ((wins.length / trades.length) * 100).toFixed(1)
  const avgWin = wins.length ? wins.reduce((s, t) => s + t.net_pnl, 0) / wins.length : 0
  const avgLoss = losses.length ? losses.reduce((s, t) => s + t.net_pnl, 0) / losses.length : 0
  const profitFactor = losses.length
    ? Math.abs(wins.reduce((s, t) => s + t.net_pnl, 0) / losses.reduce((s, t) => s + t.net_pnl, 0))
    : Infinity

  // P&L by day of week
  const byDow = useMemo(() => {
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    const map: Record<string, number> = {}
    for (const t of trades) {
      const dow = days[new Date(t.date + 'T12:00:00').getDay()]
      map[dow] = (map[dow] ?? 0) + t.net_pnl
    }
    return days.map(d => ({ day: d, pnl: parseFloat((map[d] ?? 0).toFixed(2)) }))
  }, [trades])

  // P&L by asset type
  const byAsset = useMemo(() => {
    const map: Record<string, number> = {}
    for (const t of trades) map[t.asset_type] = (map[t.asset_type] ?? 0) + t.net_pnl
    return Object.entries(map).map(([name, value]) => ({ name, value: parseFloat(value.toFixed(2)) }))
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

  const fmt = (n: number) => `${n >= 0 ? '+' : ''}$${n.toFixed(2)}`
  const tooltipStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }

  return (
    <div className="space-y-6">
      {/* Key metrics */}
      <div className="grid grid-cols-4 gap-4">
        {[
          { label: 'Win Rate', value: `${winRate}%` },
          { label: 'Avg Win', value: fmt(avgWin), color: 'var(--green)' },
          { label: 'Avg Loss', value: fmt(avgLoss), color: 'var(--red)' },
          { label: 'Profit Factor', value: isFinite(profitFactor) ? profitFactor.toFixed(2) : '∞' },
        ].map(s => (
          <div key={s.label} className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{s.label}</p>
            <p className="text-2xl font-semibold" style={{ color: s.color ?? 'var(--text)' }}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Monthly P&L bar chart */}
      <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <h3 className="text-sm font-semibold mb-4">Monthly P&L</h3>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={monthly}>
            <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} tickFormatter={v => `$${v}`} />
            <Tooltip contentStyle={tooltipStyle} formatter={(v) => [fmt(Number(v)), 'Net P&L']} />
            <Bar dataKey="pnl" radius={[4, 4, 0, 0]}>
              {monthly.map((entry, i) => (
                <Cell key={i} fill={entry.pnl >= 0 ? '#4ade80' : '#f87171'} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="grid grid-cols-2 gap-6">
        {/* P&L by day of week */}
        <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <h3 className="text-sm font-semibold mb-4">P&L by Day of Week</h3>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={byDow}>
              <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} tickFormatter={v => `$${v}`} width={55} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v) => [fmt(Number(v)), 'Net P&L']} />
              <Bar dataKey="pnl" radius={[4, 4, 0, 0]}>
                {byDow.map((entry, i) => (
                  <Cell key={i} fill={entry.pnl >= 0 ? '#4ade80' : '#f87171'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* P&L by asset type */}
        <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <h3 className="text-sm font-semibold mb-4">Trades by Asset Type</h3>
          <ResponsiveContainer width="100%" height={200}>
            <PieChart>
              <Pie data={byAsset} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={75} label={({ name, percent }) => `${name} ${((percent ?? 0) * 100).toFixed(0)}%`} labelLine={false}>
                {byAsset.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} formatter={(v) => [fmt(Number(v)), 'Net P&L']} />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}
