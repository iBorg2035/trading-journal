'use client'

import { useMemo, useState } from 'react'
import { Activity, Signal, TrendingUp, TrendingDown, Minus, AlertTriangle } from 'lucide-react'
import { computeEdgeStats } from '@/lib/edges'
import EdgeResults from '@/components/EdgeResults'

interface EdgeSignal {
  id: string
  date: string
  tool: string
  display_name: string
  signal_type: string
  side: string | null
  strategy: string | null
  raw_output: string | null
  vix: Record<string, unknown> | null
  created_at: string
}


function SignalIcon({ signal_type, side }: { signal_type: string; side: string | null }) {
  if (signal_type === 'vix_low' || signal_type === 'vix_mid') return <Minus size={14} style={{ color: 'var(--green)' }} />
  if (signal_type === 'vix_high') return <AlertTriangle size={14} style={{ color: 'var(--red)' }} />
  if (side === 'long') return <TrendingUp size={14} style={{ color: 'var(--green)' }} />
  if (side === 'short') return <TrendingDown size={14} style={{ color: 'var(--red)' }} />
  return <Activity size={14} style={{ color: 'var(--text-muted)' }} />
}

function SignalBadge({ signal_type }: { signal_type: string }) {
  const isBullish = ['gap_fill', 'directional_bias', 'bounce_setup', 'range_expansion'].includes(signal_type)
  const isBearish = ['weekly_high_fade', 'seasonal'].includes(signal_type)
  const color = isBullish ? 'var(--green-bg)' : isBearish ? 'var(--red-bg)' : 'var(--bg-hover)'
  const text = isBullish ? 'var(--green)' : isBearish ? 'var(--red)' : 'var(--text-muted)'
  return (
    <span className="px-2 py-0.5 rounded text-xs font-mono" style={{ background: color, color: text }}>
      {signal_type}
    </span>
  )
}

function SummaryCard({ signals, date }: { signals: EdgeSignal[]; date: string }) {
  const longs = signals.filter(s => s.side === 'long').length
  const shorts = signals.filter(s => s.side === 'short').length
  const neutral = signals.filter(s => !s.side).length
  const vixSignal = signals.find(s => s.tool === 'vix')

  return (
    <div className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm font-semibold">{date}</p>
        <Signal size={14} style={{ color: 'var(--green)' }} />
      </div>
      <div className="flex gap-3 text-xs">
        <span style={{ color: 'var(--green)' }}>{longs}L</span>
        <span style={{ color: 'var(--red)' }}>{shorts}S</span>
        <span style={{ color: 'var(--text-muted)' }}>{neutral}N</span>
        {vixSignal && (
          <span style={{ color: 'var(--text-muted)' }}>· VIX: {vixSignal.raw_output?.slice(0, 80)}</span>
        )}
      </div>
    </div>
  )
}

// Reports the 7am scan couldn't compute (no Monday/RTH data in the tape yet) — not signals.
const isNoSignal = (s: EdgeSignal) => /not in (the )?tape yet|no fade signal|no data \(last day/i.test(s.raw_output ?? '')

function SignalRow({ signal }: { signal: EdgeSignal }) {
  const preview = signal.raw_output?.slice(0, 300) ?? ''
  const hasMore = (signal.raw_output?.length ?? 0) > 300

  return (
    <div className="rounded-xl px-5 py-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <div className="flex items-center gap-3 mb-2">
        <SignalIcon signal_type={signal.signal_type} side={signal.side} />
        <span className="text-sm font-semibold">{signal.display_name}</span>
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{signal.tool}</span>
        <div className="ml-auto flex items-center gap-2">
          <SignalBadge signal_type={signal.signal_type} />
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {new Date(signal.created_at).toLocaleDateString()}
          </span>
        </div>
      </div>
      <pre className="text-xs leading-relaxed whitespace-pre-wrap font-sans" style={{ color: 'var(--text-muted)' }}>
        {preview}{hasMore ? '...' : ''}
      </pre>
    </div>
  )
}

export default function EdgesClient({ signals, trades }: { signals: EdgeSignal[]; trades: { edges: string[] | null; net_pnl: number | null }[] }) {
  const [filterTool, setFilterTool] = useState('All signals')
  const [filterDate, setFilterDate] = useState('')
  const [hideEmpty, setHideEmpty] = useState(true)
  const edgeStats = useMemo(() => computeEdgeStats(trades), [trades])
  const lastScan = signals.reduce((m, s) => (s.date > m ? s.date : m), '')

  const filtered = useMemo(() => {
    let f = signals
    if (filterTool !== 'All signals') f = f.filter(s => s.tool === filterTool)
    if (filterDate) f = f.filter(s => s.date === filterDate)
    if (hideEmpty) f = f.filter(s => !isNoSignal(s))
    return f
  }, [signals, filterTool, filterDate, hideEmpty])

  // Group remaining by date (most recent first)
  const byDate = useMemo(() => {
    const groups: Record<string, EdgeSignal[]> = {}
    for (const s of filtered) {
      if (!groups[s.date]) groups[s.date] = []
      groups[s.date].push(s)
    }
    return Object.entries(groups).sort(([a], [b]) => b.localeCompare(a))
  }, [filtered])

  const summaryByDate = useMemo(() => {
    const groups: Record<string, EdgeSignal[]> = {}
    for (const s of signals) {
      if (!groups[s.date]) groups[s.date] = []
      groups[s.date].push(s)
    }
    return Object.entries(groups).sort(([a], [b]) => b.localeCompare(a))
  }, [signals])


  const uniqueTools = useMemo(() => [...new Set(signals.map(s => s.tool))], [signals])

  if (signals.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-96 text-center">
        <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <Activity size={28} style={{ color: 'var(--green)' }} />
        </div>
        <h2 className="text-xl font-semibold mb-2">No edge signals yet</h2>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Edge signals appear here when the daily scanner writes to the edge_signals table.<br />
          You can still tag trades with an edge from the trade form.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <EdgeResults stats={edgeStats} />

      {/* Archive notice — the scanner stopped; don't present stale reports as live. */}
      <div className="rounded-xl px-5 py-4 space-y-1 text-sm" style={{ background: 'rgba(250,204,21,0.08)', border: '1px solid #facc15' }}>
        <p className="font-semibold flex items-center gap-2"><AlertTriangle size={14} style={{ color: '#facc15' }} /> Scanner archive — last scan {lastScan}</p>
        <p style={{ color: 'var(--text-muted)' }}>
          The daily scanner is not running, so these reports are history, not today&apos;s signals. Its statistics are
          unverified and some are known to be wrong (e.g. a &ldquo;100% next-day green&rdquo; reversal rate, &ldquo;fill guaranteed&rdquo;
          gaps). Treat them as ideas to test — the table above shows what each edge has actually done for you.
        </p>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {summaryByDate.slice(0, 5).map(([date, sigs]) => (
          <SummaryCard key={date} signals={sigs} date={date} />
        ))}
      </div>

      {/* Filters */}
      <div className="rounded-xl p-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <div className="flex flex-wrap gap-4 items-end">
          <div className="space-y-1.5">
            <label className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Tool</label>
            <div className="flex gap-1 flex-wrap">
              {['All signals', ...uniqueTools].map(t => (
                <button
                  key={t}
                  onClick={() => setFilterTool(t)}
                  className="px-3 py-1.5 rounded-lg text-sm transition-colors"
                  style={{
                    background: filterTool === t ? 'var(--green)' : 'var(--bg)',
                    color: filterTool === t ? '#000' : 'var(--text-muted)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {t.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Date</label>
            <input
              type="date"
              value={filterDate}
              onChange={e => setFilterDate(e.target.value)}
              className="px-3 py-1.5 text-sm rounded-lg"
              style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }}
            />
          </div>
          {(filterTool !== 'All signals' || filterDate) && (
            <button
              onClick={() => { setFilterTool('All signals'); setFilterDate('') }}
              className="px-3 py-1.5 rounded-lg text-sm"
              style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}
            >
              Clear
            </button>
          )}
          <label className="flex items-center gap-2 text-xs pb-2 cursor-pointer" style={{ color: 'var(--text-muted)' }}>
            <input type="checkbox" checked={hideEmpty} onChange={e => setHideEmpty(e.target.checked)} />
            Hide &ldquo;no data yet&rdquo; reports
          </label>
          <span className="text-xs ml-auto pb-2" style={{ color: 'var(--text-muted)' }}>
            {filtered.length} signals
          </span>
        </div>
      </div>

      {/* Signal list grouped by date */}
      {byDate.map(([date, sigs]) => (
        <div key={date} className="space-y-2">
          <h3 className="text-sm font-semibold sticky top-0 py-2" style={{ background: 'var(--bg)', color: 'var(--text-muted)', zIndex: 1 }}>
            {date}
            <span className="text-xs ml-2" style={{ color: 'var(--text-muted)' }}>({sigs.length})</span>
          </h3>
          {sigs.map(s => (
            <SignalRow key={s.id} signal={s} />
          ))}
        </div>
      ))}
    </div>
  )
}
