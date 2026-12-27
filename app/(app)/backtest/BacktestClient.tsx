'use client'

import { signedUsd, tradeTimes } from '@/lib/format'
import Link from 'next/link'
import { tradingDate } from '@/lib/risk'
import { useState, useMemo } from 'react'
import { Plus, FlaskConical, Upload, Undo2, Trash2, Tag, X, PlayCircle } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import type { BacktestTrade, AssetType, Side } from '@/lib/types'
import BacktestModal from '@/components/BacktestModal'
import BacktestImportModal from '@/components/BacktestImportModal'

const DAILY_GOAL = 5
const PERIODS = ['Today', 'Week', 'Month', 'All'] as const
type Period = typeof PERIODS[number]

// Local-date string — backtesting isn't gated by market hours, so plain calendar
// date (the client's own) is the right "day" boundary here, unlike the live trades
// pages which bucket by trading day.
function localISO(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// `today` is passed in (already captured once via a lazy useState initializer),
// not read here — this runs inside a useMemo during render, and reading the
// wall clock there is the same purity hazard the mount-time capture exists to avoid.
// new Date(todayISO) below is fine: it's deterministic given a fixed string, not a
// read of "now".
// Period = when you DID the backtest (backtested_on), not the market day replayed —
// a February replay done today must show under "Today".
function filterByPeriod(rows: BacktestTrade[], period: Period, today: string): BacktestTrade[] {
  if (period === 'Today') return rows.filter(t => t.backtested_on === today)
  if (period === 'Week') {
    const start = new Date(`${today}T00:00:00`)
    start.setDate(start.getDate() - start.getDay())
    return rows.filter(t => t.backtested_on >= localISO(start))
  }
  if (period === 'Month') return rows.filter(t => t.backtested_on.startsWith(today.slice(0, 7)))
  return rows
}

const fmt = signedUsd

export default function BacktestClient({ backtests, recentlyDeleted, canReplay }: {
  backtests: BacktestTrade[]; recentlyDeleted: BacktestTrade[]
  canReplay: boolean // the Replay page is only the owner's (lib/owner)
}) {
  const router = useRouter()
  const supabase = createClient()
  // Captured once — the purity rule bans new Date()/Date.now() during render.
  const [today] = useState(() => localISO(new Date()))
  const [showModal, setShowModal] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [editRow, setEditRow] = useState<BacktestTrade | null>(null)
  // All by default: opening on 'Today' showed "No backtests" whenever none were logged today.
  const [period, setPeriod] = useState<Period>('All')
  // A specific session ("View this session" after an import) — overrides Period.
  const [sessionDate, setSessionDate] = useState<string | null>(null)
  // Market-day (replayed date) range, independent of when you backtested.
  const [replayFrom, setReplayFrom] = useState('')
  const [replayTo, setReplayTo] = useState('')
  const [sortBy, setSortBy] = useState<'backtested' | 'replayed'>('backtested')
  const [symbol, setSymbol] = useState('')
  const [assetType, setAssetType] = useState<AssetType | 'All'>('All')
  const [side, setSide] = useState<Side | 'All'>('All')
  const [showTrash, setShowTrash] = useState(false)

  // Local mirrors of the two server lists. Deleting is already committed server-side
  // (BacktestModal sets deleted_at before calling onDeleted) — these just move the
  // row between the two lists optimistically so the UI doesn't wait on a refetch.
  // Resynced from the props during render (not an effect — react-hooks/set-state-in-effect)
  // whenever the server data changes.
  const [localBacktests, setLocalBacktests] = useState(backtests)
  const [localRecentlyDeleted, setLocalRecentlyDeleted] = useState(recentlyDeleted)
  const [prevBacktests, setPrevBacktests] = useState(backtests)
  const [prevRecentlyDeleted, setPrevRecentlyDeleted] = useState(recentlyDeleted)
  if (backtests !== prevBacktests) {
    setPrevBacktests(backtests)
    setLocalBacktests(backtests)
  }
  if (recentlyDeleted !== prevRecentlyDeleted) {
    setPrevRecentlyDeleted(recentlyDeleted)
    setLocalRecentlyDeleted(recentlyDeleted)
  }
  const [restoreError, setRestoreError] = useState('')

  // Bulk tagging — CSV-imported trades always land with blank strategy/tags (the
  // importer has no way to know your setup name), so retroactively tagging a whole
  // batch of them one at a time in the modal is real friction. Select rows, set a
  // Strategy and/or Setup Tags value once, apply to all of them in a single update.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkStrategy, setBulkStrategy] = useState('')
  const [bulkTags, setBulkTags] = useState('')
  const [bulkApplying, setBulkApplying] = useState(false)
  const [bulkError, setBulkError] = useState('')

  function toggleSelected(id: string) {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function clearSelection() {
    setSelectedIds(new Set())
    setBulkStrategy('')
    setBulkTags('')
    setBulkError('')
  }

  async function applyBulkTags() {
    if (selectedIds.size === 0) return
    const strategy = bulkStrategy.trim()
    const tags = bulkTags.trim()
    if (!strategy && !tags) { setBulkError('Enter a Strategy and/or Setup Tags to apply'); return }
    setBulkApplying(true)
    setBulkError('')
    // Only touch fields the user actually filled in — leaving one blank means
    // "don't change this field" on the selected rows, not "clear it".
    const patch: Record<string, string> = {}
    if (strategy) patch.strategy = strategy
    if (tags) patch.setup_tags = tags
    const ids = Array.from(selectedIds)
    const { error } = await supabase.from('backtest_trades').update(patch).in('id', ids)
    setBulkApplying(false)
    if (error) { setBulkError(`Could not apply tags: ${error.message}`); return }
    setLocalBacktests(prev => prev.map(t => (selectedIds.has(t.id) ? { ...t, ...patch } : t)))
    clearSelection()
  }

  // The DB delete already happened (soft-delete, in BacktestModal) — just reflect it.
  function handleSoftDelete(row: BacktestTrade) {
    setLocalBacktests(prev => prev.filter(t => t.id !== row.id))
    setLocalRecentlyDeleted(prev => [row, ...prev])
    // Drop it from any in-progress bulk-tag selection too — the bulk bar's count
    // would otherwise include a row no longer visible in the table.
    setSelectedIds(prev => {
      if (!prev.has(row.id)) return prev
      const next = new Set(prev)
      next.delete(row.id)
      return next
    })
  }

  async function handleRestore(row: BacktestTrade) {
    setRestoreError('')
    const { error } = await supabase.from('backtest_trades').update({ deleted_at: null }).eq('id', row.id)
    if (error) { setRestoreError(`Could not restore the ${row.symbol} backtest from ${row.date}. (${error.message})`); return }
    setLocalRecentlyDeleted(prev => prev.filter(t => t.id !== row.id))
    setLocalBacktests(prev =>
      [...prev, row].sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? '')),
    )
  }

  const loggedToday = useMemo(() => localBacktests.filter(t => t.backtested_on === today).length, [localBacktests, today])
  const goalHit = loggedToday >= DAILY_GOAL
  const goalPct = Math.min(1, loggedToday / DAILY_GOAL)

  const filtered = useMemo(() => {
    let t = sessionDate ? localBacktests.filter(x => x.backtested_on === sessionDate) : filterByPeriod(localBacktests, period, today)
    if (replayFrom) t = t.filter(x => x.date >= replayFrom)
    if (replayTo) t = t.filter(x => x.date <= replayTo)
    if (symbol.trim()) t = t.filter(x => x.symbol.toLowerCase().includes(symbol.toLowerCase()))
    if (assetType !== 'All') t = t.filter(x => x.asset_type === assetType)
    if (side !== 'All') t = t.filter(x => x.side === side)
    const byReplay = (a: BacktestTrade, b: BacktestTrade) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? '')
    return [...t].sort(sortBy === 'replayed'
      ? byReplay
      : (a, b) => b.backtested_on.localeCompare(a.backtested_on) || byReplay(a, b))
  }, [localBacktests, period, sessionDate, replayFrom, replayTo, sortBy, symbol, assetType, side, today])

  const netPnl = filtered.reduce((s, t) => s + t.net_pnl, 0)
  const wins = filtered.filter(t => t.net_pnl > 0).length
  const winRate = filtered.length ? ((wins / filtered.length) * 100).toFixed(1) : '0.0'
  const avgPnl = filtered.length ? netPnl / filtered.length : 0

  // "Select all" only ever touches the currently-FILTERED rows — selections outside
  // the current filter (if the user tweaks Period/Symbol mid-selection) are left
  // alone rather than silently dropped.
  const allFilteredSelected = filtered.length > 0 && filtered.every(t => selectedIds.has(t.id))
  function toggleSelectAllFiltered() {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (allFilteredSelected) filtered.forEach(t => next.delete(t.id))
      else filtered.forEach(t => next.add(t.id))
      return next
    })
  }

  const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }
  const selectStyle = { ...inputStyle, appearance: 'none' as const }
  const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }

  return (
    <div className="space-y-4">
      {/* Title row */}
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <FlaskConical size={20} style={{ color: 'var(--blue)' }} />
            Backtest Log
          </h2>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
            Hypothetical trades against historical data — kept fully separate from your live prop-eval journal.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {localRecentlyDeleted.length > 0 && (
            <button onClick={() => setShowTrash(v => !v)}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm"
              style={{ background: showTrash ? 'var(--bg-hover)' : 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
              <Trash2 size={14} /> Recently Deleted ({localRecentlyDeleted.length})
            </button>
          )}
          <button onClick={() => setShowImport(true)} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            <Upload size={14} /> Import CSV
          </button>
          <button onClick={() => setShowModal(true)} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold" style={{ background: 'var(--blue)', color: '#000' }}>
            <Plus size={14} /> Log Backtest Trade
          </button>
        </div>
      </div>

      {/* Recently Deleted — soft-deleted rows stay recoverable for 1 hour, even
          across a tab close/reload (unlike a client-side undo timer). */}
      {showTrash && localRecentlyDeleted.length > 0 && (
        <div className="rounded-xl overflow-hidden" style={cardStyle}>
          <div className="px-5 py-3 text-xs" style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            Deleted within the last hour — restore or they&apos;ll drop off this list for good.
          </div>
          <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {localRecentlyDeleted.map(t => (
              <div key={t.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{t.date}</span>
                <span className="font-semibold">{t.symbol}</span>
                <span className="text-xs uppercase" style={{ color: t.side === 'long' ? 'var(--green)' : 'var(--red)' }}>{t.side}</span>
                <span className="font-semibold" style={{ color: t.net_pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(t.net_pnl)}</span>
                <button onClick={() => handleRestore(t)}
                  className="ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-opacity hover:opacity-80"
                  style={{ background: 'var(--blue)', color: '#000' }}>
                  <Undo2 size={13} /> Restore
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {restoreError && (
        <p className="text-sm px-1" style={{ color: 'var(--red)' }}>{restoreError}</p>
      )}

      {/* Daily goal */}
      <div className="rounded-xl p-5" style={cardStyle}>
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-semibold">Today&apos;s goal</span>
          <span className="text-sm font-semibold" style={{ color: goalHit ? 'var(--green)' : 'var(--text-muted)' }}>
            {loggedToday} of {DAILY_GOAL}{goalHit ? ' — done!' : ''}
          </span>
        </div>
        <div className="h-2.5 rounded-full overflow-hidden" style={{ background: 'var(--bg)' }}>
          <div className="h-full rounded-full transition-all" style={{ width: `${goalPct * 100}%`, background: goalHit ? 'var(--green)' : 'var(--blue)' }} />
        </div>
        {!goalHit && (
          <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
            {DAILY_GOAL - loggedToday} more to hit your daily backtesting goal.
          </p>
        )}
      </div>

      {/* Filters */}
      <div className="rounded-xl p-5 space-y-4" style={cardStyle}>
        <div className="flex flex-wrap gap-4 items-end">
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Backtested</label>
            <div className="flex gap-1">
              {sessionDate && (
                <button onClick={() => setSessionDate(null)} title="Clear session filter"
                  className="px-3 py-1.5 rounded-lg text-sm flex items-center gap-1" style={{ background: 'var(--blue)', color: '#000', border: '1px solid var(--border)' }}>
                  {sessionDate} <X size={12} />
                </button>
              )}
              {PERIODS.map(p => (
                <button key={p} onClick={() => { setPeriod(p); setSessionDate(null) }}
                  className="px-3 py-1.5 rounded-lg text-sm transition-colors"
                  style={{ background: !sessionDate && period === p ? 'var(--blue)' : 'var(--bg)', color: !sessionDate && period === p ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Symbol</label>
            <input value={symbol} onChange={e => setSymbol(e.target.value)} placeholder="e.g. MNQ" className="px-3 py-1.5 text-sm w-32" style={inputStyle} />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Asset Type</label>
            <select value={assetType} onChange={e => setAssetType(e.target.value as AssetType | 'All')} className="px-3 py-1.5 text-sm pr-8" style={selectStyle}>
              <option>All</option>
              {(['options', 'futures', 'stocks', 'crypto', 'bets'] as AssetType[]).map(t => <option key={t} value={t} className="capitalize">{t}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Side</label>
            <select value={side} onChange={e => setSide(e.target.value as Side | 'All')} className="px-3 py-1.5 text-sm pr-8" style={selectStyle}>
              <option>All</option>
              <option value="long">Long</option>
              <option value="short">Short</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Replayed from</label>
            <input type="date" value={replayFrom} onChange={e => setReplayFrom(e.target.value)} className="px-3 py-1.5 text-sm" style={inputStyle} />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>to</label>
            <input type="date" value={replayTo} onChange={e => setReplayTo(e.target.value)} className="px-3 py-1.5 text-sm" style={inputStyle} />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Sort by</label>
            <select value={sortBy} onChange={e => setSortBy(e.target.value as 'backtested' | 'replayed')} className="px-3 py-1.5 text-sm pr-8" style={selectStyle}>
              <option value="backtested">Date backtested</option>
              <option value="replayed">Replayed date</option>
            </select>
          </div>
        </div>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px rounded-xl overflow-hidden" style={{ border: '1px solid var(--border)' }}>
        {[
          { label: 'Backtests', value: String(filtered.length), color: 'var(--text)' },
          { label: 'Net P&L', value: fmt(netPnl), color: netPnl >= 0 ? 'var(--green)' : 'var(--red)' },
          { label: 'Win Rate', value: `${winRate}%`, color: parseFloat(winRate) >= 50 ? 'var(--green)' : 'var(--red)' },
          { label: 'Avg P&L', value: fmt(avgPnl), color: avgPnl >= 0 ? 'var(--green)' : 'var(--red)' },
        ].map(s => (
          <div key={s.label} className="px-5 py-4 text-center" style={{ background: 'var(--bg-card)' }}>
            <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{s.label}</p>
            <p className="font-semibold" style={{ color: s.color }}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Bulk tag bar — select rows below, set Strategy/Setup Tags once, apply to all
          of them. Blank fields are left untouched on the selected rows, not cleared. */}
      {selectedIds.size > 0 && (
        <div className="rounded-xl p-4 space-y-3" style={{ background: 'var(--bg-card)', border: '1px solid var(--blue)' }}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold flex items-center gap-2">
              <Tag size={14} style={{ color: 'var(--blue)' }} /> {selectedIds.size} selected
            </span>
            <button onClick={clearSelection} className="flex items-center gap-1 text-xs" style={{ color: 'var(--text-muted)' }}>
              <X size={13} /> Clear
            </button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Strategy</label>
              <input value={bulkStrategy} onChange={e => setBulkStrategy(e.target.value)} placeholder="e.g. 15 min FVG" className="px-3 py-1.5 text-sm w-48" style={inputStyle} />
            </div>
            <div className="space-y-1">
              <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Setup Tags</label>
              <input value={bulkTags} onChange={e => setBulkTags(e.target.value)} placeholder="comma-separated" className="px-3 py-1.5 text-sm w-56" style={inputStyle} />
            </div>
            <button onClick={applyBulkTags} disabled={bulkApplying}
              className="px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50"
              style={{ background: 'var(--blue)', color: '#000' }}>
              {bulkApplying ? 'Applying...' : `Apply to ${selectedIds.size}`}
            </button>
          </div>
          {bulkError && <p className="text-xs" style={{ color: 'var(--red)' }}>{bulkError}</p>}
        </div>
      )}

      {/* Table */}
      <div className="rounded-xl overflow-x-auto" style={cardStyle}>
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            {localBacktests.length > 0 ? (
              <>
                <p className="font-semibold mb-1">No backtests match these filters</p>
                <button onClick={() => { setPeriod('All'); setSessionDate(null); setReplayFrom(''); setReplayTo(''); setSymbol(''); setAssetType('All'); setSide('All') }} className="text-sm underline" style={{ color: 'var(--text-muted)' }}>
                  Clear filters
                </button>
              </>
            ) : (
              <>
                <p className="font-semibold mb-1">No backtests logged yet</p>
                <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                  Log a hypothetical trade from a historical setup{canReplay ? ' — try starting from the Replay page' : ''}.
                </p>
              </>
            )}
          </div>
        ) : (
          <table className="w-full text-sm min-w-[740px]">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                <th className="px-4 py-3 text-left" style={{ width: 36 }}>
                  <input type="checkbox" checked={allFilteredSelected} onChange={toggleSelectAllFiltered} aria-label="Select all" />
                </th>
                {['Backtested', 'Replayed', 'Time', 'Symbol', 'Side', 'Entry', 'Exit', 'Qty', 'Net P&L', 'Result', 'Strategy', ''].map(h => (
                  <th key={h} className="px-4 py-3 text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map(t => {
                const win = t.net_pnl > 0
                const be = t.net_pnl === 0
                return (
                  <tr key={t.id} style={{ borderBottom: '1px solid var(--border)', cursor: 'pointer' }} className="hover:opacity-80" onClick={() => setEditRow(t)}>
                    <td className="px-4 py-3" onClick={e => e.stopPropagation()}>
                      <input type="checkbox" checked={selectedIds.has(t.id)} onChange={() => toggleSelected(t.id)} aria-label={`Select ${t.symbol} ${t.date}`} />
                    </td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{t.backtested_on}</td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">{t.date}</td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap tabular-nums">{tradeTimes(t.time, t.exit_time)}</td>
                    <td className="px-4 py-3 font-semibold">{t.symbol}</td>
                    <td className="px-4 py-3">
                      <span className="text-xs font-semibold uppercase" style={{ color: t.side === 'long' ? 'var(--green)' : 'var(--red)' }}>{t.side}</span>
                    </td>
                    <td className="px-4 py-3">${t.entry_price}</td>
                    <td className="px-4 py-3">${t.exit_price}</td>
                    <td className="px-4 py-3" style={{ color: 'var(--text-muted)' }}>{t.entry_qty}</td>
                    <td className="px-4 py-3 font-semibold" style={{ color: win ? 'var(--green)' : be ? 'var(--text)' : 'var(--red)' }}>{fmt(t.net_pnl)}</td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded text-xs font-semibold" style={{ background: win ? 'var(--green-bg)' : be ? 'var(--bg-hover)' : 'var(--red-bg)', color: win ? 'var(--green)' : be ? 'var(--text)' : 'var(--red)' }}>
                        {win ? 'WIN' : be ? 'BE' : 'LOSS'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs" style={{ color: 'var(--text-muted)' }}>{t.strategy || '—'}</td>
                    <td className="px-2 py-3" onClick={e => e.stopPropagation()}>
                      {canReplay && t.time && (
                        <Link prefetch={false} href={`/replay?day=${tradingDate(t.date, t.time)}&trade=${t.id}&kind=backtest`} title="Replay this trade on the chart"
                          className="inline-flex p-1.5 rounded-md hover:opacity-80" style={{ color: 'var(--text-muted)', border: '1px solid var(--border)' }}>
                          <PlayCircle size={14} />
                        </Link>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {showModal && <BacktestModal onClose={() => setShowModal(false)} onSaved={() => router.refresh()} />}
      {editRow && (
        <BacktestModal
          backtest={editRow}
          onClose={() => setEditRow(null)}
          onSaved={() => { setEditRow(null); router.refresh() }}
          onDeleted={deleted => { setEditRow(null); handleSoftDelete(deleted) }}
        />
      )}
      {showImport && <BacktestImportModal onClose={() => setShowImport(false)} onViewImported={d => { setSessionDate(d); setReplayFrom(''); setReplayTo('') }} />}
    </div>
  )
}
