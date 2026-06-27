'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Play, Pause, RotateCcw, ChevronLeft, ChevronRight, Gauge } from 'lucide-react'

// One OHLCV candle, stored compactly as a tuple in the static month files:
// [ "HH:MM" (ET), open, high, low, close, volume ]
type Candle = [string, number, number, number, number, number]
type MonthData = Record<string, Candle[]>

interface ReplayTrade {
  id: string
  date: string
  time: string | null
  exit_time: string | null
  symbol: string
  side: string
  entry_price: number
  exit_price: number
  stop_loss: number | null
  take_profit: number | null
  net_pnl: number
  exit_qty: number
}

interface CandleIndex {
  symbol: string
  interval: string
  tz: string
  months: string[]
  dates: string[]
  first: string
  last: string
}

const SPEEDS = [
  { label: '1×', ms: 350 },
  { label: '2×', ms: 175 },
  { label: '4×', ms: 90 },
  { label: '8×', ms: 45 },
]

// "HH:MM:SS" or "HH:MM" -> minutes since midnight. Null on anything unparseable.
function toMin(t: string | null): number | null {
  if (!t) return null
  const m = /^(\d{1,2}):(\d{2})/.exec(t)
  if (!m) return null
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10)
}

// Index of the candle whose 5-min bucket contains the given time (last bar at/under it).
function candleIdxForMin(candles: Candle[], min: number | null): number | null {
  if (min == null || candles.length === 0) return null
  let idx = 0
  for (let i = 0; i < candles.length; i++) {
    const cMin = toMin(candles[i][0])
    if (cMin != null && cMin <= min) idx = i
    else if (cMin != null && cMin > min) break
  }
  return idx
}

function fmtPrice(n: number): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
function fmtMoney(n: number): string {
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${n < 0 ? '-' : ''}$${s}`
}

export default function ReplayClient({ trades }: { trades: ReplayTrade[] }) {
  const [index, setIndex] = useState<CandleIndex | null>(null)
  const [indexError, setIndexError] = useState('')
  const [dateOverride, setDateOverride] = useState('')
  const [candles, setCandles] = useState<Candle[]>([])
  const [loadingDay, setLoadingDay] = useState(false)
  const [dayError, setDayError] = useState('')

  const [cursor, setCursor] = useState(0) // candles revealed (0..n)
  const [playing, setPlaying] = useState(false)
  const [speedIdx, setSpeedIdx] = useState(0)
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null)

  const monthCache = useRef<Record<string, MonthData>>({})

  // Trades grouped by date, and the set of dates that have candle coverage.
  const tradesByDate = useMemo(() => {
    const m: Record<string, ReplayTrade[]> = {}
    for (const t of trades) (m[t.date] ??= []).push(t)
    return m
  }, [trades])

  const candleDateSet = useMemo(() => new Set(index?.dates ?? []), [index])

  // Your trade days that we actually have price data for — the primary picker.
  const replayableTradeDates = useMemo(
    () => Object.keys(tradesByDate).filter(d => candleDateSet.has(d)).sort().reverse(),
    [tradesByDate, candleDateSet],
  )

  // Default to the most recent replayable trade day, else the latest day we have
  // candles for. Derived in render (not an effect) so there's no setState cascade.
  const defaultDate = useMemo(
    () => (index ? (replayableTradeDates[0] ?? index.last) : ''),
    [index, replayableTradeDates],
  )
  const date = dateOverride || defaultDate

  // Load the candle index once.
  useEffect(() => {
    let active = true
    fetch('/data/mnq-5m/index.json')
      .then(r => { if (!r.ok) throw new Error(`index ${r.status}`); return r.json() })
      .then((idx: CandleIndex) => { if (active) setIndex(idx) })
      .catch(() => { if (active) setIndexError('Could not load price data index.') })
    return () => { active = false }
  }, [])

  // Load the selected day's candles (cache month files). All setState happens inside
  // the async loader, never synchronously in the effect body.
  useEffect(() => {
    if (!date) return
    let active = true
    async function load() {
      setLoadingDay(true)
      setDayError('')
      const month = date.slice(0, 7)
      try {
        let data = monthCache.current[month]
        if (!data) {
          const r = await fetch(`/data/mnq-5m/${month}.json`)
          if (!r.ok) throw new Error(`month ${r.status}`)
          data = await r.json() as MonthData
          monthCache.current[month] = data
        }
        if (!active) return
        const day = data[date] ?? []
        setCandles(day)
        setCursor(day.length)
        setPlaying(false)
        setSelectedTradeId(tradesByDate[date]?.[0]?.id ?? null)
        setDayError(day.length === 0 ? 'No price data for this date.' : '')
      } catch {
        if (active) { setCandles([]); setDayError('No price data for this date.') }
      } finally {
        if (active) setLoadingDay(false)
      }
    }
    load()
    return () => { active = false }
  }, [date, tradesByDate])

  // Playback ticker.
  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => {
      setCursor(c => {
        if (c >= candles.length) return c
        const next = c + 1
        if (next >= candles.length) setPlaying(false)
        return next
      })
    }, SPEEDS[speedIdx].ms)
    return () => clearInterval(id)
  }, [playing, speedIdx, candles.length])

  const dayTrades = tradesByDate[date] ?? []
  const selectedTrade = dayTrades.find(t => t.id === selectedTradeId) ?? null

  function shiftDate(dir: -1 | 1) {
    if (!index) return
    const dates = index.dates
    const i = dates.indexOf(date)
    if (i === -1) return
    const j = i + dir
    if (j >= 0 && j < dates.length) setDateOverride(dates[j])
  }

  function play() {
    if (cursor >= candles.length) setCursor(1)
    setPlaying(true)
  }
  function restart() { setPlaying(false); setCursor(Math.min(1, candles.length)) }

  function replayTrade(t: ReplayTrade) {
    setSelectedTradeId(t.id)
    const entryIdx = candleIdxForMin(candles, toMin(t.time))
    setCursor(entryIdx == null ? candles.length : Math.max(1, entryIdx - 12))
    setPlaying(false)
  }

  return (
    <div className="space-y-5">
      {/* Date controls */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <button onClick={() => shiftDate(-1)} disabled={!index} className="p-2 rounded-lg disabled:opacity-40" style={btn}><ChevronLeft size={16} /></button>
          <input
            type="date" value={date} min={index?.first} max={index?.last}
            onChange={e => setDateOverride(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg" style={btn}
          />
          <button onClick={() => shiftDate(1)} disabled={!index} className="p-2 rounded-lg disabled:opacity-40" style={btn}><ChevronRight size={16} /></button>
        </div>

        {replayableTradeDates.length > 0 && (
          <select value={replayableTradeDates.includes(date) ? date : ''} onChange={e => e.target.value && setDateOverride(e.target.value)} className="px-3 py-2 text-sm rounded-lg" style={btn}>
            <option value="">Jump to a trade day…</option>
            {replayableTradeDates.map(d => {
              const pnl = (tradesByDate[d] ?? []).reduce((s, t) => s + (t.net_pnl ?? 0), 0)
              const n = (tradesByDate[d] ?? []).length
              return <option key={d} value={d}>{d} · {n} trade{n > 1 ? 's' : ''} · {fmtMoney(pnl)}</option>
            })}
          </select>
        )}

        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {index ? `MNQ · 5-min · ${index.first} → ${index.last}` : indexError || 'Loading price data…'}
        </span>
      </div>

      {/* Chart */}
      <div className="rounded-xl p-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        {indexError ? (
          <div className="h-[460px] flex items-center justify-center text-sm" style={{ color: 'var(--red)' }}>{indexError}</div>
        ) : loadingDay ? (
          <div className="h-[460px] flex items-center justify-center text-sm" style={{ color: 'var(--text-muted)' }}>Loading…</div>
        ) : dayError ? (
          <div className="h-[460px] flex flex-col items-center justify-center text-center gap-2">
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{dayError}</p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Weekends, holidays, and dates outside {index?.first}–{index?.last} have no candles.</p>
          </div>
        ) : (
          <CandleChart candles={candles} cursor={cursor} trades={dayTrades} selected={selectedTrade} />
        )}
      </div>

      {/* Playback controls */}
      {candles.length > 0 && !dayError && (
        <div className="rounded-xl p-4 space-y-3" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <div className="flex items-center gap-3">
            <button onClick={playing ? () => setPlaying(false) : play} className="px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2" style={{ background: 'var(--green)', color: '#000' }}>
              {playing ? <><Pause size={15} /> Pause</> : <><Play size={15} /> Play</>}
            </button>
            <button onClick={restart} className="p-2 rounded-lg" style={btn} title="Restart"><RotateCcw size={15} /></button>
            <button onClick={() => setSpeedIdx(i => (i + 1) % SPEEDS.length)} className="px-3 py-2 rounded-lg text-sm flex items-center gap-1.5" style={btn} title="Playback speed">
              <Gauge size={14} /> {SPEEDS[speedIdx].label}
            </button>
            <span className="text-xs tabular-nums ml-auto" style={{ color: 'var(--text-muted)' }}>
              {cursor > 0 ? candles[Math.min(cursor, candles.length) - 1][0] : '--:--'} ET · bar {Math.min(cursor, candles.length)}/{candles.length}
            </span>
          </div>
          <input
            type="range" min={1} max={candles.length} value={Math.min(Math.max(cursor, 1), candles.length)}
            onChange={e => { setPlaying(false); setCursor(parseInt(e.target.value, 10)) }}
            className="w-full"
          />
        </div>
      )}

      {/* Trades on this day */}
      {dayTrades.length > 0 && (
        <div className="rounded-xl p-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <h3 className="font-semibold text-sm mb-3">Trades on {date}</h3>
          <div className="space-y-2">
            {dayTrades.map(t => {
              const isSel = t.id === selectedTradeId
              const win = (t.net_pnl ?? 0) >= 0
              return (
                <div key={t.id} onClick={() => setSelectedTradeId(t.id)}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 p-3 rounded-lg cursor-pointer text-sm"
                  style={{ background: 'var(--bg)', border: `1px solid ${isSel ? 'var(--green)' : 'var(--border)'}` }}>
                  <span className="font-semibold px-2 py-0.5 rounded text-xs" style={{ background: t.side === 'long' ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)', color: t.side === 'long' ? 'var(--green)' : 'var(--red)' }}>
                    {t.side?.toUpperCase()}
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>{t.time?.slice(0, 5) ?? '--:--'}{t.exit_time ? `→${t.exit_time.slice(0, 5)}` : ''}</span>
                  <span>In {fmtPrice(t.entry_price)} · Out {fmtPrice(t.exit_price)}</span>
                  {t.stop_loss != null && <span style={{ color: 'var(--text-muted)' }}>SL {fmtPrice(t.stop_loss)}</span>}
                  {t.take_profit != null && <span style={{ color: 'var(--text-muted)' }}>TP {fmtPrice(t.take_profit)}</span>}
                  <span className="font-semibold" style={{ color: win ? 'var(--green)' : 'var(--red)' }}>{fmtMoney(t.net_pnl ?? 0)}</span>
                  <button onClick={e => { e.stopPropagation(); replayTrade(t) }} className="ml-auto px-3 py-1 rounded text-xs font-semibold flex items-center gap-1" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
                    <Play size={12} /> Replay
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {dayTrades.length === 0 && candles.length > 0 && !dayError && (
        <p className="text-sm text-center" style={{ color: 'var(--text-muted)' }}>No journaled trades on this date — exploring price action only.</p>
      )}
    </div>
  )
}

const btn = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' } as const

// ---------------------------------------------------------------------------
// Custom SVG candlestick chart. Reveals candles[0..cursor) so playback animates.
// Y-scale is fixed over the whole session so the chart doesn't jump while playing.
// ---------------------------------------------------------------------------
function CandleChart({ candles, cursor, trades, selected }: {
  candles: Candle[]; cursor: number; trades: ReplayTrade[]; selected: ReplayTrade | null
}) {
  const W = 1000, H = 460
  const mL = 8, mR = 70, mT = 16, mB = 26
  const innerW = W - mL - mR
  const innerH = H - mT - mB
  const n = candles.length

  // Full-day price extent (+ any trade levels so markers always fit).
  const { lo, hi } = useMemo(() => {
    let lo = Infinity, hi = -Infinity
    for (const c of candles) { if (c[3] < lo) lo = c[3]; if (c[2] > hi) hi = c[2] }
    for (const t of trades) {
      for (const v of [t.entry_price, t.exit_price, t.stop_loss, t.take_profit]) {
        if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v }
      }
    }
    if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1 }
    const pad = (hi - lo) * 0.06 || 1
    return { lo: lo - pad, hi: hi + pad }
  }, [candles, trades])

  const x = (i: number) => mL + (i + 0.5) * (innerW / Math.max(n, 1))
  const y = (p: number) => mT + (hi - p) / (hi - lo) * innerH
  const cw = Math.max(1, (innerW / Math.max(n, 1)) * 0.6)

  // Price gridlines.
  const ticks = useMemo(() => {
    const out: number[] = []
    const steps = 6
    for (let i = 0; i <= steps; i++) out.push(lo + (hi - lo) * (i / steps))
    return out
  }, [lo, hi])

  const reveal = Math.min(cursor, n)

  function tradeMarker(t: ReplayTrade, role: 'entry' | 'exit') {
    const time = role === 'entry' ? t.time : t.exit_time
    const price = role === 'entry' ? t.entry_price : t.exit_price
    const idx = candleIdxForMin(candles, toMin(time))
    if (idx == null || idx >= reveal) return null
    const cx = x(idx), cy = y(price)
    if (role === 'entry') {
      const up = t.side === 'long'
      const color = up ? 'var(--green)' : 'var(--red)'
      const dy = up ? 9 : -9
      return (
        <g key={`${t.id}-entry`}>
          <polygon points={`${cx},${cy} ${cx - 5},${cy + dy} ${cx + 5},${cy + dy}`} fill={color} />
          <line x1={cx} y1={mT} x2={cx} y2={H - mB} stroke={color} strokeWidth={0.5} strokeDasharray="2 3" opacity={0.4} />
        </g>
      )
    }
    const win = (t.net_pnl ?? 0) >= 0
    return <circle key={`${t.id}-exit`} cx={cx} cy={cy} r={4} fill={win ? 'var(--green)' : 'var(--red)'} stroke="#000" strokeWidth={0.5} />
  }

  function level(price: number | null, color: string, label: string) {
    if (price == null) return null
    const cy = y(price)
    return (
      <g key={label}>
        <line x1={mL} y1={cy} x2={mL + innerW} y2={cy} stroke={color} strokeWidth={0.75} strokeDasharray="4 4" opacity={0.7} />
        <text x={mL + innerW + 3} y={cy + 3} fontSize={9} fill={color}>{label}</text>
      </g>
    )
  }

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }}>
      {/* price grid */}
      {ticks.map((p, i) => (
        <g key={i}>
          <line x1={mL} y1={y(p)} x2={mL + innerW} y2={y(p)} stroke="var(--border)" strokeWidth={0.5} opacity={0.5} />
          <text x={mL + innerW + 3} y={y(p) + 3} fontSize={9} fill="var(--text-muted)">{fmtPrice(p)}</text>
        </g>
      ))}

      {/* time labels — roughly hourly (every 12 bars on 5-min) */}
      {candles.map((c, i) => (i % 12 === 0 && i < reveal ? (
        <text key={i} x={x(i)} y={H - mB + 14} fontSize={8} fill="var(--text-muted)" textAnchor="middle">{c[0]}</text>
      ) : null))}

      {/* candles */}
      {candles.slice(0, reveal).map((c, i) => {
        const [, o, h, l, cl] = c
        const up = cl >= o
        const color = up ? 'var(--green)' : 'var(--red)'
        const bodyTop = y(Math.max(o, cl))
        const bodyH = Math.max(1, Math.abs(y(o) - y(cl)))
        return (
          <g key={i}>
            <line x1={x(i)} y1={y(h)} x2={x(i)} y2={y(l)} stroke={color} strokeWidth={0.75} />
            <rect x={x(i) - cw / 2} y={bodyTop} width={cw} height={bodyH} fill={color} />
          </g>
        )
      })}

      {/* selected trade levels */}
      {selected && (
        <>
          {level(selected.entry_price, 'var(--text)', `entry ${fmtPrice(selected.entry_price)}`)}
          {level(selected.exit_price, 'var(--text-muted)', `exit ${fmtPrice(selected.exit_price)}`)}
          {level(selected.stop_loss, 'var(--red)', selected.stop_loss != null ? `SL ${fmtPrice(selected.stop_loss)}` : '')}
          {level(selected.take_profit, 'var(--green)', selected.take_profit != null ? `TP ${fmtPrice(selected.take_profit)}` : '')}
        </>
      )}

      {/* trade entry/exit markers (all trades on the day) */}
      {trades.map(t => tradeMarker(t, 'entry'))}
      {trades.map(t => tradeMarker(t, 'exit'))}
    </svg>
  )
}
