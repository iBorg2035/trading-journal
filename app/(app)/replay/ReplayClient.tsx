'use client'

import { signedUsd } from '@/lib/format'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import { Play, Pause, ChevronLeft, ChevronRight, Eye, EyeOff, FlaskConical, Layers, SkipForward } from 'lucide-react'
import BacktestModal from '@/components/BacktestModal'
import type { ChartLine, ChartMarker } from '@/components/ReplayChart'
import { tradingDate } from '@/lib/risk'
import {
  aggregate, etHHMM, etToEpoch, etYMD, firstTouch, referenceLevels, addDaysYMD, PRACTICE_STARTS, etOffsetSec, type Bar,
} from '@/lib/replay'

// The chart touches `window`/canvas — client only.
const ReplayChart = dynamic(() => import('@/components/ReplayChart'), { ssr: false })

export interface ReplayTrade {
  id: string
  kind: 'live' | 'backtest'
  date: string
  time: string | null
  exit_time: string | null
  symbol: string
  side: string
  entry_price: number
  exit_price: number | null
  stop_loss: number | null
  take_profit: number | null
  net_pnl: number | null
  exit_qty: number | null
  strategy: string | null
  setup_tags: string | null
}

type Kind = 'both' | 'live' | 'backtest'
const TFS = [1, 5, 15] as const
const SPEEDS = [{ label: '1×', ms: 900 }, { label: '3×', ms: 300 }, { label: '10×', ms: 90 }, { label: '30×', ms: 30 }, { label: '100×', ms: 9 }]
const fmt = signedUsd
const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const btn = 'px-2.5 py-1.5 rounded-lg text-xs transition-colors disabled:opacity-40'

interface DayData { day: string; source: string; bars: Bar[]; prev: Bar[] }

// Start of the candle (in UTC epoch) that contains `t` on a `tf`-minute ET grid —
// markers must sit on an existing candle's time.
function bucketOf(t: number, tf: number) {
  const local = t + etOffsetSec(t)
  return local - (local % (tf * 60)) - etOffsetSec(t)
}

export default function ReplayClient({ trades, availableDays, initialDay, initialTradeId, initialKind, initialStart }: {
  trades: ReplayTrade[]
  availableDays: string[]
  initialDay: string | null
  initialTradeId: string | null
  initialKind: 'live' | 'backtest' | null
  initialStart: string | null
}) {
  const router = useRouter()
  const available = useMemo(() => new Set(availableDays), [availableDays])
  const [kind, setKind] = useState<Kind>(initialKind ?? 'both')
  const [tf, setTf] = useState<number>(5)
  const [day, setDay] = useState<string | null>(initialDay)
  const [focusTradeId, setFocusTradeId] = useState<string | null>(initialTradeId)
  const [startKey, setStartKey] = useState<string | null>(initialStart)
  const [data, setData] = useState<DayData | null>(null)
  const [loadError, setLoadError] = useState('')
  const [cursor, setCursor] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speedIdx, setSpeedIdx] = useState(1)
  const [spoilerFree, setSpoilerFree] = useState(true)
  const [showLevels, setShowLevels] = useState(true)
  const [logAt, setLogAt] = useState<{ date: string; time: string; price: number } | null>(null)
  const [practiceDate, setPracticeDate] = useState('')

  // Trades grouped by TRADING day (an entry at/after 18:00 ET belongs to the next day).
  const byDay = useMemo(() => {
    const m = new Map<string, ReplayTrade[]>()
    for (const t of trades) {
      if (kind !== 'both' && t.kind !== kind) continue
      const d = tradingDate(t.date, t.time)
      m.set(d, [...(m.get(d) ?? []), t])
    }
    return m
  }, [trades, kind])
  const dayList = useMemo(() => [...byDay.keys()].sort().reverse(), [byDay])

  // Load the selected day's bars. All state updates happen in the async callback.
  useEffect(() => {
    if (!day) return
    let active = true
    fetch(`/api/market/day?day=${day}`)
      .then(async r => {
        const j = await r.json()
        if (!active) return
        if (!r.ok) { setData(null); setLoadError(j.error ?? 'Could not load this day'); return }
        setLoadError('')
        setData({ day, source: j.source, bars: j.bars, prev: j.prev })
      })
      .catch(() => { if (active) setLoadError('Could not load this day') })
    return () => { active = false }
  }, [day])

  const dayTrades = useMemo(() => (day ? byDay.get(day) ?? [] : []), [byDay, day])

  // Where each trade actually filled and exited on the 1-minute data.
  const placed = useMemo(() => {
    if (!data) return []
    return dayTrades.filter(t => t.time).map(t => {
      const stamp = etToEpoch(t.date, t.time!)
      const fill = firstTouch(data.bars, t.entry_price, stamp) ?? stamp
      let exit: number | null = null
      if (t.exit_price != null) {
        const exitStamp = t.exit_time ? etToEpoch(t.exit_time < t.time! ? addDaysYMD(t.date, 1) : t.date, t.exit_time) : null
        exit = firstTouch(data.bars, t.exit_price, Math.max(fill + 60, exitStamp ?? fill + 60), 24 * 60) ?? exitStamp
      }
      return { t, fill, exit }
    }).sort((a, b) => a.fill - b.fill)
  }, [data, dayTrades])

  // Initial cursor whenever a day's data arrives: the focused trade minus 60 minutes,
  // a requested practice start, the first trade minus 60 minutes, or 07:00 ET.
  const [placedFor, setPlacedFor] = useState<string | null>(null)
  if (data && placedFor !== `${data.day}|${focusTradeId}|${startKey}`) {
    setPlacedFor(`${data.day}|${focusTradeId}|${startKey}`)
    const first = data.bars[0]?.[0] ?? 0
    const focus = placed.find(p => p.t.id === focusTradeId)
    const start = PRACTICE_STARTS.find(s => s.key === startKey)
    const target = focus ? focus.fill - 3600 : start ? start.at(data.day) : placed[0] ? placed[0].fill - 3600 : etToEpoch(data.day, '07:00')
    setCursor(Math.max(first, target))
    setPlaying(false)
  }

  const lastBar = data?.bars[data.bars.length - 1]?.[0] ?? 0
  const firstBar = data?.bars[0]?.[0] ?? 0
  // "Next trade" lands 15 min BEFORE the fill (spoiler-free lead-in). The next trade
  // is the first one whose jump target is still ahead of the cursor — otherwise a
  // second click inside that lead-in would pick the same trade and go nowhere.
  const nextTradeAt = (() => {
    for (const p of placed) {
      const at = Math.max(firstBar, p.fill - 15 * 60)
      if (p.fill > cursor && at > cursor) return at
    }
    return null
  })()

  // Playback: one minute per tick.
  useEffect(() => {
    if (!playing || !data) return
    const id = setInterval(() => {
      setCursor(c => Math.min(c + 60, lastBar))
    }, SPEEDS[speedIdx].ms)
    return () => clearInterval(id)
  }, [playing, speedIdx, data, lastBar])

  // Reached the end of the day: stop (adjust-state-during-render, no effect cascade).
  if (playing && lastBar && cursor >= lastBar) setPlaying(false)

  const step = useCallback((dir: 1 | -1) => {
    setPlaying(false)
    setCursor(c => Math.min(lastBar, Math.max(firstBar, c + dir * tf * 60)))
  }, [lastBar, firstBar, tf])

  // Keyboard: space = play/pause, arrows = step one candle.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return
      if (e.code === 'Space') { e.preventDefault(); setPlaying(p => !p) }
      if (e.code === 'ArrowRight') { e.preventDefault(); step(1) }
      if (e.code === 'ArrowLeft') { e.preventDefault(); step(-1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step])

  const candles = useMemo(
    () => (data ? aggregate([...data.prev, ...data.bars], tf, cursor) : []),
    [data, tf, cursor],
  )
  const currentPrice = candles[candles.length - 1]?.close ?? null

  const visible = placed.filter(p => !spoilerFree || p.fill <= cursor)
  const markers: ChartMarker[] = visible.flatMap(p => {
    const long = p.t.side === 'long'
    const tag = p.t.kind === 'backtest' ? 'BT ' : ''
    const out: ChartMarker[] = [{
      time: bucketOf(p.fill, tf), position: long ? 'belowBar' : 'aboveBar', shape: long ? 'arrowUp' : 'arrowDown',
      color: p.t.kind === 'backtest' ? 'var(--blue)' : long ? 'var(--green)' : 'var(--red)', text: `${tag}${long ? 'L' : 'S'} ${p.t.entry_price}`,
    }]
    if (p.exit && (!spoilerFree || p.exit <= cursor)) {
      const pnl = p.t.net_pnl
      out.push({ time: bucketOf(p.exit, tf), position: long ? 'aboveBar' : 'belowBar', shape: 'circle',
        color: pnl != null && pnl >= 0 ? 'var(--green)' : 'var(--red)', text: `${tag}exit ${p.t.exit_price}${pnl != null ? ` ${fmt(pnl)}` : ''}` })
    }
    return out
  }).sort((a, b) => a.time - b.time)

  // Lines: entry / stop / target while a trade is open at the cursor, and reference
  // levels that are already known at the cursor.
  const lines: ChartLine[] = []
  for (const p of placed) {
    if (p.fill > cursor || (p.exit != null && p.exit <= cursor)) continue
    lines.push({ key: `e${p.t.id}`, price: p.t.entry_price, color: '#e5e7eb', title: 'entry', dashed: true })
    if (p.t.stop_loss) lines.push({ key: `s${p.t.id}`, price: p.t.stop_loss, color: 'var(--red)', title: 'stop', dashed: true })
    if (p.t.take_profit) lines.push({ key: `t${p.t.id}`, price: p.t.take_profit, color: 'var(--green)', title: 'target', dashed: true })
  }
  const levels = useMemo(() => (data ? referenceLevels(data.day, data.bars, data.prev) : []), [data])
  if (showLevels) for (const l of levels) if (l.knownAt <= cursor) lines.push({ key: l.key, price: l.price, color: l.color, title: l.label })

  function openDay(d: string, opts: { trade?: string | null; start?: string | null } = {}) {
    setDay(d)
    setFocusTradeId(opts.trade ?? null)
    setStartKey(opts.start ?? null)
    setPlacedFor(null)
    if (d !== day) setData(null)
    const q = new URLSearchParams({ day: d, ...(opts.trade ? { trade: opts.trade } : {}), ...(opts.start ? { start: opts.start } : {}) })
    window.history.replaceState(null, '', `/replay?${q}`)
  }

  function startPractice() {
    if (!practiceDate) return
    const ok = available.has(practiceDate)
    if (!ok) { setLoadError(`No market data for ${practiceDate} (weekend, holiday, or outside the data range)`); return }
    openDay(practiceDate, { start: 'london' })
  }

  const cursorLabel = cursor ? `${etYMD(cursor)} ${etHHMM(cursor)} ET` : ''

  return (
    <div className="space-y-4">
      {/* Top controls */}
      <div className="rounded-xl p-4 flex flex-wrap items-end gap-4" style={cardStyle}>
        <div className="space-y-1">
          <p className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Show</p>
          <div className="flex gap-1">
            {(['both', 'live', 'backtest'] as Kind[]).map(k => (
              <button key={k} onClick={() => setKind(k)} className={btn}
                style={{ background: kind === k ? 'var(--accent)' : 'var(--bg)', color: kind === k ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                {k === 'both' ? 'Live + Backtest' : k === 'live' ? 'Live' : 'Backtest'}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <p className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Practice from scratch</p>
          <div className="flex gap-1">
            <input type="date" value={practiceDate} onChange={e => setPracticeDate(e.target.value)}
              min={availableDays[0]} max={availableDays[availableDays.length - 1]}
              className="px-2 py-1 text-xs rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
            <button onClick={startPractice} disabled={!practiceDate} className={btn} style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>Start</button>
          </div>
        </div>
        <p className="text-xs ml-auto" style={{ color: 'var(--text-muted)' }}>
          1-minute MNQ data · {availableDays[0]} → {availableDays[availableDays.length - 1]} · times in ET
        </p>
      </div>

      <div className="flex flex-col lg:flex-row gap-4">
        {/* Day list */}
        <div className="lg:w-56 shrink-0 rounded-xl overflow-hidden" style={cardStyle}>
          <p className="px-4 py-3 text-xs uppercase tracking-wider" style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            Days with trades ({dayList.length})
          </p>
          <div className="max-h-64 lg:max-h-[640px] overflow-y-auto">
            {dayList.length === 0 && <p className="px-4 py-3 text-sm" style={{ color: 'var(--text-muted)' }}>No trades yet.</p>}
            {dayList.map(d => {
              const ts = byDay.get(d) ?? []
              const has = available.has(d)
              const live = ts.filter(t => t.kind === 'live').length, bt = ts.length - live
              return (
                <button key={d} onClick={() => has && openDay(d)} disabled={!has}
                  title={has ? '' : 'No 1-minute data for this day'}
                  className="w-full text-left px-4 py-2 text-sm flex justify-between items-center disabled:opacity-40"
                  style={{ background: d === day ? 'color-mix(in srgb, var(--accent) 10%, transparent)' : 'transparent', color: d === day ? 'var(--accent)' : 'var(--text)', borderBottom: '1px solid var(--border)' }}>
                  <span>{d}</span>
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {live ? `${live}L` : ''}{live && bt ? ' · ' : ''}{bt ? `${bt}BT` : ''}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Chart + controls */}
        <div className="flex-1 min-w-0 space-y-3">
          {!day && (
            <div className="rounded-xl p-10 text-center text-sm" style={{ ...cardStyle, color: 'var(--text-muted)' }}>
              Pick a day on the left to review your trades, or choose a date under <strong>Practice from scratch</strong>.
            </div>
          )}
          {loadError && <p className="text-sm" style={{ color: 'var(--red)' }}>{loadError}</p>}
          {day && (
            <>
              <div className="rounded-xl p-3 flex flex-wrap items-center gap-2" style={cardStyle}>
                <button onClick={() => step(-1)} aria-label="Back one candle" className={btn} style={{ background: 'var(--bg)', border: '1px solid var(--border)' }} title="Back one candle (←)"><ChevronLeft size={14} /></button>
                <button onClick={() => setPlaying(p => !p)} disabled={!data} className={`${btn} font-semibold flex items-center gap-1`}
                  style={{ background: 'var(--accent)', color: '#000' }} title="Play / pause (space)">
                  {playing ? <><Pause size={13} /> Pause</> : <><Play size={13} /> Play</>}
                </button>
                <button onClick={() => step(1)} aria-label="Forward one candle" className={btn} style={{ background: 'var(--bg)', border: '1px solid var(--border)' }} title="Forward one candle (→)"><ChevronRight size={14} /></button>
                <div className="flex gap-1">
                  {SPEEDS.map((s, i) => (
                    <button key={s.label} onClick={() => setSpeedIdx(i)} className={btn}
                      style={{ background: speedIdx === i ? 'var(--bg-hover)' : 'transparent', color: speedIdx === i ? 'var(--text)' : 'var(--text-muted)', border: '1px solid var(--border)' }}>{s.label}</button>
                  ))}
                </div>
                <div className="flex gap-1">
                  {TFS.map(m => (
                    <button key={m} onClick={() => setTf(m)} className={btn}
                      style={{ background: tf === m ? 'var(--accent)' : 'var(--bg)', color: tf === m ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>{m}m</button>
                  ))}
                </div>
                <span className="text-xs font-mono ml-auto" style={{ color: 'var(--text)' }}>{cursorLabel}</span>
              </div>

              <div className="rounded-xl overflow-hidden" style={{ ...cardStyle, height: 520 }}>
                {data ? <ReplayChart candles={candles} dataKey={`${data.day}|${tf}`} markers={markers} lines={lines} />
                  : <div className="h-full flex items-center justify-center text-sm" style={{ color: 'var(--text-muted)' }}>Loading {day}…</div>}
              </div>

              <div className="rounded-xl p-3 flex flex-wrap items-center gap-2" style={cardStyle}>
                <span className="text-xs uppercase tracking-wider mr-1" style={{ color: 'var(--text-muted)' }}>Jump to</span>
                {data && PRACTICE_STARTS.map(s => (
                  <button key={s.key} onClick={() => { setPlaying(false); setCursor(Math.max(firstBar, s.at(data.day))) }} className={btn}
                    style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>{s.label}</button>
                ))}
                {nextTradeAt !== null && (
                  <button onClick={() => { setPlaying(false); setCursor(nextTradeAt) }}
                    className={`${btn} flex items-center gap-1`} style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                    <SkipForward size={12} /> Next trade
                  </button>
                )}
                <div className="flex gap-2 ml-auto">
                  <button onClick={() => setSpoilerFree(v => !v)} className={`${btn} flex items-center gap-1`} style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}
                    title="Spoiler-free hides trades until the replay reaches them">
                    {spoilerFree ? <EyeOff size={12} /> : <Eye size={12} />} {spoilerFree ? 'Spoiler-free' : 'Showing all'}
                  </button>
                  <button onClick={() => setShowLevels(v => !v)} className={`${btn} flex items-center gap-1`} style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: showLevels ? 'var(--text)' : 'var(--text-muted)' }}>
                    <Layers size={12} /> Levels
                  </button>
                  <button onClick={() => currentPrice != null && setLogAt({ date: etYMD(cursor), time: etHHMM(cursor), price: currentPrice })} disabled={!data}
                    className={`${btn} font-semibold flex items-center gap-1`} style={{ background: 'var(--blue)', color: '#000' }}>
                    <FlaskConical size={12} /> Log backtest here
                  </button>
                </div>
              </div>

              {/* Trades on this day */}
              {placed.length > 0 && (
                <div className="rounded-xl overflow-x-auto" style={cardStyle}>
                  <table className="w-full text-sm">
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border)' }}>
                        {['', 'Filled', 'Side', 'Entry', 'Exit', 'Net', 'Setup'].map(h => (
                          <th key={h} className="px-3 py-2 text-left text-xs uppercase tracking-wider font-normal" style={{ color: 'var(--text-muted)' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {placed.map(p => {
                        const revealed = !spoilerFree || (p.exit != null ? p.exit <= cursor : p.fill <= cursor)
                        return (
                          <tr key={p.t.id} onClick={() => { setPlaying(false); setCursor(Math.max(firstBar, p.fill - 15 * 60)) }}
                            className="cursor-pointer hover:opacity-80" style={{ borderBottom: '1px solid var(--border)' }}>
                            <td className="px-3 py-2"><span className="text-xs px-1.5 py-0.5 rounded" style={{ background: p.t.kind === 'backtest' ? 'color-mix(in srgb, var(--blue) 15%, transparent)' : 'color-mix(in srgb, var(--green) 12%, transparent)', color: p.t.kind === 'backtest' ? 'var(--blue)' : 'var(--green)' }}>{p.t.kind === 'backtest' ? 'BT' : 'Live'}</span></td>
                            <td className="px-3 py-2 font-mono text-xs">{p.fill <= cursor || !spoilerFree ? etHHMM(p.fill) : '—'}</td>
                            <td className="px-3 py-2 uppercase text-xs" style={{ color: p.t.side === 'long' ? 'var(--green)' : 'var(--red)' }}>{p.t.side}</td>
                            <td className="px-3 py-2">{p.fill <= cursor || !spoilerFree ? p.t.entry_price : '—'}</td>
                            <td className="px-3 py-2">{revealed ? p.t.exit_price ?? '—' : '—'}</td>
                            <td className="px-3 py-2 font-semibold" style={{ color: (p.t.net_pnl ?? 0) >= 0 ? 'var(--green)' : 'var(--red)' }}>{revealed && p.t.net_pnl != null ? fmt(p.t.net_pnl) : '—'}</td>
                            <td className="px-3 py-2 text-xs" style={{ color: 'var(--text-muted)' }}>{p.t.setup_tags ?? p.t.strategy ?? ''}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {data?.source === 'yahoo' && (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Free Yahoo data for this day — 23:59–00:08 ET each night and the first minutes after a Sunday reopen are missing.
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {logAt && (
        <BacktestModal onClose={() => setLogAt(null)} onSaved={() => { setLogAt(null); router.refresh() }}
          initialDate={logAt.date} initialSymbol="MNQ" initialTime={logAt.time} initialEntryPrice={logAt.price} />
      )}
    </div>
  )
}
