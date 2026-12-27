'use client'

import { axisUsd, signedUsd, usd } from '@/lib/format'
import { useId, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, Legend } from 'recharts'
import {
  PRESETS, presetRanges, splitRanges, inRange, rangeStats, whatChanged,
  type ComparePreset, type DateRange, type RangeStats,
} from '@/lib/compare'
import { shiftDateISO } from '@/lib/risk'

export interface CompareRow {
  date: string
  time: string | null
  net_pnl: number | null
  gross_pnl: number | null
  fees: number | null
  side: string
  symbol: string
  session: string | null
  account_id: string | null
  entry_price: number
}

const money = signedUsd
const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }
const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }

type Kind = 'money' | 'count' | 'pct' | 'ratio'
// better: 1 = higher is better, -1 = lower is better, 0 = neither (just more or less).
const METRICS: { label: string; get: (s: RangeStats) => number | null; kind: Kind; better: 1 | -1 | 0 }[] = [
  { label: 'Net P&L', get: s => s.netPnl, kind: 'money', better: 1 },
  { label: 'Trades', get: s => s.trades, kind: 'count', better: 0 },
  { label: 'Win rate', get: s => s.winRate, kind: 'pct', better: 1 },
  { label: 'Profit factor', get: s => s.profitFactor, kind: 'ratio', better: 1 },
  { label: 'Avg per trade', get: s => s.expectancy, kind: 'money', better: 1 },
  { label: 'Avg win', get: s => s.avgWin, kind: 'money', better: 1 },
  { label: 'Avg loss', get: s => s.avgLoss, kind: 'money', better: 1 },
  { label: 'Largest win', get: s => s.largestWin, kind: 'money', better: 1 },
  { label: 'Largest loss', get: s => s.largestLoss, kind: 'money', better: 1 },
  { label: 'Trading days', get: s => s.days, kind: 'count', better: 0 },
  { label: 'Green days', get: s => s.greenDays, kind: 'count', better: 1 },
  { label: 'Red days', get: s => s.redDays, kind: 'count', better: -1 },
  { label: 'Avg per day', get: s => s.avgDay, kind: 'money', better: 1 },
  { label: 'Best day', get: s => s.bestDay, kind: 'money', better: 1 },
  { label: 'Worst day', get: s => s.worstDay, kind: 'money', better: 1 },
  { label: 'Max drawdown', get: s => s.maxDrawdown, kind: 'money', better: 1 },
  { label: 'Fees', get: s => -s.fees, kind: 'money', better: 1 },
]

function fmt(v: number | null, kind: Kind): string {
  if (v == null) return '—'
  if (kind === 'money') return money(v)
  if (kind === 'pct') return `${v}%`
  if (kind === 'ratio') return v.toFixed(2)
  return String(v)
}

function fmtDelta(d: number, kind: Kind): string {
  const sign = d > 0 ? '+' : d < 0 ? '-' : ''
  if (kind === 'money') return `${sign}${usd(Math.abs(d))}`
  if (kind === 'pct') return `${sign}${Math.abs(d).toFixed(1)} pts`
  if (kind === 'ratio') return `${sign}${Math.abs(d).toFixed(2)}`
  return `${sign}${Math.abs(d)}`
}

const rangeText = (r: DateRange) => (r.from ? (r.from === r.to ? r.from : `${r.from} → ${r.to}`) : `up to ${r.to}`)

export default function CompareClient({ trades, today }: { trades: CompareRow[]; today: string }) {
  const [preset, setPreset] = useState<ComparePreset>('week')
  const [split, setSplit] = useState(() => shiftDateISO(today, -30))
  const [custom, setCustom] = useState(() => {
    const p = presetRanges('30d', today)
    return { aFrom: p.a.from, aTo: p.a.to, bFrom: p.b.from, bTo: p.b.to }
  })
  const id = useId()

  const { a, b } = useMemo(() => {
    if (preset === 'split') return splitRanges(split || today, today)
    if (preset === 'custom') {
      return {
        a: { from: custom.aFrom, to: custom.aTo || today, label: 'Range A' },
        b: { from: custom.bFrom, to: custom.bTo || today, label: 'Range B' },
      }
    }
    return presetRanges(preset, today)
  }, [preset, split, custom, today])

  const aTrades = useMemo(() => inRange(trades, a), [trades, a])
  const bTrades = useMemo(() => inRange(trades, b), [trades, b])
  const sa = useMemo(() => rangeStats(aTrades), [aTrades])
  const sb = useMemo(() => rangeStats(bTrades), [bTrades])
  const changed = useMemo(() => whatChanged(aTrades, bTrades), [aTrades, bTrades])
  const curve = useMemo(() => {
    const n = Math.max(sa.dailyCurve.length, sb.dailyCurve.length)
    return Array.from({ length: n }, (_, i) => ({ day: i + 1, a: sa.dailyCurve[i]?.cum ?? null, b: sb.dailyCurve[i]?.cum ?? null }))
  }, [sa, sb])
  const invalidCustom = preset === 'custom' && ((custom.aFrom && custom.aTo && custom.aFrom > custom.aTo) || (custom.bFrom && custom.bTo && custom.bFrom > custom.bTo))

  const dateInput = (label: string, value: string, onChange: (v: string) => void, key: string) => (
    <label className="space-y-1 text-xs" htmlFor={`${id}-${key}`}>
      <span className="uppercase tracking-wider" style={muted}>{label}</span>
      <input id={`${id}-${key}`} type="date" value={value} onChange={e => onChange(e.target.value)}
        className="block px-3 py-1.5 text-sm rounded-lg" style={inputStyle} />
    </label>
  )

  return (
    <div className="space-y-6 max-w-5xl">
      <Link href="/analytics" className="inline-flex items-center gap-1 text-sm" style={muted}>
        <ArrowLeft size={14} /> Analytics
      </Link>

      {/* What to compare */}
      <div className="rounded-xl p-5 space-y-4" style={card}>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Compare">
          {PRESETS.map(p => (
            <button key={p.value} type="button" role="radio" aria-checked={preset === p.value} onClick={() => setPreset(p.value)}
              className="px-3 py-1.5 rounded-lg text-sm"
              style={{ background: preset === p.value ? 'var(--accent)' : 'var(--bg)', color: preset === p.value ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
              {p.label}
            </button>
          ))}
        </div>
        {preset === 'split' && (
          <div className="flex flex-wrap items-end gap-4">
            {dateInput('Changed on', split, setSplit, 'split')}
            <p className="text-xs pb-2" style={muted}>e.g. the day you started a new rule. Compares everything from that day on against everything before it.</p>
          </div>
        )}
        {preset === 'custom' && (
          <div className="flex flex-wrap gap-6">
            <div className="flex flex-wrap gap-3">
              {dateInput('A from', custom.aFrom, v => setCustom(c => ({ ...c, aFrom: v })), 'af')}
              {dateInput('A to', custom.aTo, v => setCustom(c => ({ ...c, aTo: v })), 'at')}
            </div>
            <div className="flex flex-wrap gap-3">
              {dateInput('B from', custom.bFrom, v => setCustom(c => ({ ...c, bFrom: v })), 'bf')}
              {dateInput('B to', custom.bTo, v => setCustom(c => ({ ...c, bTo: v })), 'bt')}
            </div>
          </div>
        )}
        {invalidCustom && <p className="text-xs" style={{ color: 'var(--red)' }}>A range&apos;s start is after its end — swap the dates.</p>}
        <p className="text-xs" style={muted}>By trading day (a session opening at 6pm ET counts toward the next day), like the rest of the app.</p>
      </div>

      {/* Side by side */}
      <div className="rounded-xl overflow-hidden" style={card}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                <th className="px-5 py-3 text-left text-xs uppercase tracking-wider font-normal" style={muted}>Metric</th>
                <th className="px-5 py-3 text-right font-semibold">
                  {a.label}<span className="block text-xs font-normal" style={muted}>{rangeText(a)}</span>
                </th>
                <th className="px-5 py-3 text-right font-semibold">
                  {b.label}<span className="block text-xs font-normal" style={muted}>{rangeText(b)}</span>
                </th>
                <th className="px-5 py-3 text-right text-xs uppercase tracking-wider font-normal" style={muted}>A vs B</th>
              </tr>
            </thead>
            <tbody>
              {METRICS.map(m => {
                const va = m.get(sa), vb = m.get(sb)
                const d = va != null && vb != null ? Math.round((va - vb) * 100) / 100 : null
                const good = d == null || d === 0 || m.better === 0 ? null : (d > 0) === (m.better === 1)
                const shown = m.label === 'Fees' ? (v: number | null) => (v == null ? '—' : usd(Math.abs(v))) : (v: number | null) => fmt(v, m.kind)
                return (
                  <tr key={m.label} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td className="px-5 py-2" style={muted}>{m.label}</td>
                    <td className="px-5 py-2 text-right font-semibold">{shown(va)}</td>
                    <td className="px-5 py-2 text-right">{shown(vb)}</td>
                    <td className="px-5 py-2 text-right" style={{ color: good == null ? 'var(--text-muted)' : good ? 'var(--green)' : 'var(--red)' }}>
                      {d == null ? '—' : m.label === 'Fees' ? fmtDelta(-d, 'money') : fmtDelta(d, m.kind)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {(sa.trades === 0 || sb.trades === 0) && (
          <p className="text-xs px-5 py-3" style={muted}>{sa.trades === 0 ? a.label : b.label} has no closed trades.</p>
        )}
      </div>

      {/* Cumulative P&L, day by day */}
      {curve.length > 0 && (
        <div className="rounded-xl p-6" style={card}>
          <h3 className="text-sm font-semibold mb-1">Cumulative P&amp;L by trading day</h3>
          <p className="text-xs mb-4" style={muted}>Day 1 is each range&apos;s first trading day with trades.</p>
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={curve}>
              <XAxis dataKey="day" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={64} tickFormatter={axisUsd} />
              <ReferenceLine y={0} stroke="var(--border)" />
              <Tooltip contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
                labelFormatter={v => `Day ${v}`} formatter={(v, name) => [v == null ? '—' : money(Number(v)), name]} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line type="monotone" dataKey="a" name={a.label} stroke="var(--green)" strokeWidth={2} dot={false} connectNulls={false} />
              <Line type="monotone" dataKey="b" name={b.label} stroke="var(--blue)" strokeWidth={2} dot={false} connectNulls={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Where the difference came from */}
      {changed.length > 0 && (
        <div className="rounded-xl overflow-hidden" style={card}>
          <div className="px-5 pt-5 pb-3">
            <h3 className="text-sm font-semibold">Where the difference came from</h3>
            <p className="text-xs mt-0.5" style={muted}>Net P&amp;L by side, session, weekday and symbol — biggest change first.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)', ...muted }}>
                  <th className="px-5 py-2 text-left text-xs uppercase tracking-wider font-normal">Attribute</th>
                  <th className="px-5 py-2 text-right text-xs uppercase tracking-wider font-normal">{a.label}</th>
                  <th className="px-5 py-2 text-right text-xs uppercase tracking-wider font-normal">{b.label}</th>
                  <th className="px-5 py-2 text-right text-xs uppercase tracking-wider font-normal">Change</th>
                </tr>
              </thead>
              <tbody>
                {changed.map(r => (
                  <tr key={r.key} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td className="px-5 py-2">{r.label}</td>
                    <td className="px-5 py-2 text-right">{r.aCount ? <>{money(r.a)} <span className="text-xs" style={muted}>({r.aCount})</span></> : '—'}</td>
                    <td className="px-5 py-2 text-right">{r.bCount ? <>{money(r.b)} <span className="text-xs" style={muted}>({r.bCount})</span></> : '—'}</td>
                    <td className="px-5 py-2 text-right font-semibold" style={{ color: r.delta > 0 ? 'var(--green)' : r.delta < 0 ? 'var(--red)' : 'var(--text-muted)' }}>{money(r.delta)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
