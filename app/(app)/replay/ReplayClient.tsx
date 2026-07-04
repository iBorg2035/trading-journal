'use client'

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Play, Pause, RotateCcw, ChevronLeft, ChevronRight, Gauge } from 'lucide-react'

// One OHLCV candle, stored compactly as a tuple in the static month files:
// [ "HH:MM" (ET), open, high, low, close, volume, ma50, ma200 ]
// ma50/ma200 are continuous 50/200-period SMAs of the 5-min close; null until
// enough prior bars exist at the very start of the dataset.
type Candle = [string, number, number, number, number, number, number | null, number | null]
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
// Times BEFORE the first bar return null — mapping them to bar 0 would draw a
// confidently wrong marker (e.g. an 09:30 trade on a Sunday session that opens 18:00).
function candleIdxForMin(candles: Candle[], min: number | null): number | null {
  if (min == null || candles.length === 0) return null
  const firstMin = toMin(candles[0][0])
  if (firstMin != null && min < firstMin) return null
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

  // Trades grouped by date, and the set of dates that have candle coverage. Each day's
  // list is sorted chronologically — the server sends newest-first, but a replay reads
  // top-to-bottom in session order and defaults to the day's FIRST trade.
  const tradesByDate = useMemo(() => {
    const m: Record<string, ReplayTrade[]> = {}
    for (const t of trades) (m[t.date] ??= []).push(t)
    for (const d of Object.keys(m)) m[d].sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''))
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
          // Cap the cache — a session browsing across years would otherwise retain
          // tens of MB of parsed candles (enough to reload a mobile tab). Insertion
          // order approximates LRU well enough here.
          const keys = Object.keys(monthCache.current)
          if (keys.length >= 6) delete monthCache.current[keys[0]]
          monthCache.current[month] = data
        }
        if (!active) return
        const day = data[date] ?? []
        // Session order: the server sends newest-first; the trade list and default
        // selection should read chronologically (first trade of the day first).
        setCandles(day)
        setCursor(day.length)
        setPlaying(false)
        setSelectedTradeId(tradesByDate[date]?.[0]?.id ?? null)
        setDayError(day.length === 0 ? 'No price data for this date.' : '')
      } catch {
        // Fetch failure ≠ weekend/holiday: say so, and stop a running playback that
        // would otherwise keep ticking no-ops against the failed day.
        if (active) {
          setCandles([])
          setPlaying(false)
          setDayError('Could not load price data — check your connection and reselect the date to retry.')
        }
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

  const dayTrades = useMemo(() => tradesByDate[date] ?? [], [tradesByDate, date])
  const selectedTrade = useMemo(() => dayTrades.find(t => t.id === selectedTradeId) ?? null, [dayTrades, selectedTradeId])

  function shiftDate(dir: -1 | 1) {
    if (!index) return
    const dates = index.dates
    let i = dates.indexOf(date)
    if (i === -1) {
      // Current date isn't a trading day (weekend/holiday picked in the input) — the
      // chevrons must still move to the nearest trading day, not silently no-op.
      // dates is sorted ascending; find the first entry past the current date.
      let insert = dates.length
      for (let k = 0; k < dates.length; k++) {
        if (dates[k] > date) { insert = k; break }
      }
      i = dir === 1 ? insert - 1 : insert // step lands on the adjacent trading day
    }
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
          <>
            <CandleChart key={date} candles={candles} cursor={cursor} trades={dayTrades} selected={selectedTrade} />
            <div className="flex items-center gap-4 mt-2 px-1 text-xs" style={{ color: 'var(--text-muted)' }}>
              <span className="flex items-center gap-1.5"><span style={{ width: 14, height: 2, background: '#ef4444', display: 'inline-block' }} /> MA 50</span>
              <span className="flex items-center gap-1.5"><span style={{ width: 14, height: 2, background: '#ffffff', display: 'inline-block' }} /> MA 200</span>
              <span className="ml-auto">Hover the chart for price, time &amp; OHLC</span>
            </div>
          </>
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
// A crosshair tracks the pointer: the vertical line snaps to the hovered bar (with
// a time tag + OHLC readout); the horizontal line follows the pointer price.
// ---------------------------------------------------------------------------
const W = 1000, H = 460, mL = 8, mR = 70, mT = 16, mB = 26
const innerW = W - mL - mR
const innerH = H - mT - mB

const xOf = (i: number, n: number) => mL + (i + 0.5) * (innerW / Math.max(n, 1))
const yOf = (p: number, lo: number, hi: number) => mT + (hi - p) / (hi - lo) * innerH

// Full-session price extent (+ any trade levels so markers/lines always fit), padded.
function priceExtent(candles: Candle[], trades: ReplayTrade[]): { lo: number; hi: number } {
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
}

// Static chart layers (grid, candles, trade levels + markers). Memoized so pointer
// moves — which only touch the crosshair overlay — don't re-render hundreds of bars.
const StaticLayers = memo(function StaticLayers({ candles, reveal, trades, selected, lo, hi }: {
  candles: Candle[]; reveal: number; trades: ReplayTrade[]; selected: ReplayTrade | null; lo: number; hi: number
}) {
  const n = candles.length
  const cw = Math.max(1, (innerW / Math.max(n, 1)) * 0.6)
  const x = (i: number) => xOf(i, n)
  const y = (p: number) => yOf(p, lo, hi)

  const ticks: number[] = []
  for (let i = 0; i <= 6; i++) ticks.push(lo + (hi - lo) * (i / 6))

  // 50/200-period SMA polylines over the revealed bars (baked into each candle at
  // indices 6/7). Leading nulls are skipped; the series is continuous once seeded.
  const maLine = (field: 6 | 7, color: string) => {
    const pts: string[] = []
    for (let i = 0; i < reveal; i++) {
      const m = candles[i][field]
      if (m != null) pts.push(`${x(i).toFixed(1)},${y(m).toFixed(1)}`)
    }
    if (pts.length < 2) return null
    return <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth={1.2} opacity={0.95} strokeLinejoin="round" />
  }

  const marker = (t: ReplayTrade, role: 'entry' | 'exit') => {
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

  const level = (price: number | null, color: string, label: string) => {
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
    <>
      {/* price grid */}
      {ticks.map((p, i) => (
        <g key={`g${i}`}>
          <line x1={mL} y1={y(p)} x2={mL + innerW} y2={y(p)} stroke="var(--border)" strokeWidth={0.5} opacity={0.5} />
          <text x={mL + innerW + 3} y={y(p) + 3} fontSize={9} fill="var(--text-muted)">{fmtPrice(p)}</text>
        </g>
      ))}

      {/* time labels — roughly hourly (every 12 bars on 5-min) */}
      {candles.map((c, i) => (i % 12 === 0 && i < reveal ? (
        <text key={`t${i}`} x={x(i)} y={H - mB + 14} fontSize={8} fill="var(--text-muted)" textAnchor="middle">{c[0]}</text>
      ) : null))}

      {/* candles */}
      {candles.slice(0, reveal).map((c, i) => {
        const [, o, h, l, cl] = c
        const up = cl >= o
        const color = up ? 'var(--green)' : 'var(--red)'
        const bodyTop = y(Math.max(o, cl))
        const bodyH = Math.max(1, Math.abs(y(o) - y(cl)))
        return (
          <g key={`c${i}`}>
            <line x1={x(i)} y1={y(h)} x2={x(i)} y2={y(l)} stroke={color} strokeWidth={0.75} />
            <rect x={x(i) - cw / 2} y={bodyTop} width={cw} height={bodyH} fill={color} />
          </g>
        )
      })}

      {/* moving averages: 50 red, 200 white */}
      {maLine(7, '#ffffff')}
      {maLine(6, '#ef4444')}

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
      {trades.map(t => marker(t, 'entry'))}
      {trades.map(t => marker(t, 'exit'))}
    </>
  )
})

function CandleChart({ candles, cursor, trades, selected }: {
  candles: Candle[]; cursor: number; trades: ReplayTrade[]; selected: ReplayTrade | null
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<{ idx: number; vy: number } | null>(null)
  const n = candles.length
  const reveal = Math.min(cursor, n)

  const { lo, hi } = useMemo(() => priceExtent(candles, trades), [candles, trades])

  // Map a screen point into viewBox units via the inverse screen CTM — robust to any
  // CSS scaling/letterboxing. Snap x to the nearest revealed bar; clamp y to the plot.
  function moveTo(clientX: number, clientY: number) {
    const svg = svgRef.current
    if (!svg || reveal <= 0) return
    const ctm = svg.getScreenCTM()
    if (!ctm) return
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
    let idx = Math.round((p.x - mL) / (innerW / Math.max(n, 1)) - 0.5)
    idx = Math.max(0, Math.min(reveal - 1, idx))
    const vy = Math.max(mT, Math.min(mT + innerH, p.y))
    setHover({ idx, vy })
  }

  // Clamp the hovered bar to what's currently revealed, so scrubbing the slider
  // backward pins the crosshair to the last visible bar instead of a hidden one.
  const hIdx = hover ? Math.min(hover.idx, reveal - 1) : -1
  const hoverCandle = hIdx >= 0 ? candles[hIdx] : null
  const hoverPrice = hover ? hi - (hover.vy - mT) / innerH * (hi - lo) : 0
  const cx = hIdx >= 0 ? xOf(hIdx, n) : 0
  const timeTagX = Math.min(Math.max(cx - 20, mL), mL + innerW - 40)

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      // pan-y (not none): the chart fills a phone viewport, and swallowing vertical
      // swipes would trap the user on the chart card, unable to scroll to the controls.
      style={{ display: 'block', cursor: reveal > 0 ? 'crosshair' : 'default', touchAction: 'pan-y' }}
      onMouseMove={e => moveTo(e.clientX, e.clientY)}
      onMouseLeave={() => setHover(null)}
      onTouchStart={e => { const t = e.touches[0]; if (t) moveTo(t.clientX, t.clientY) }}
      onTouchMove={e => { const t = e.touches[0]; if (t) moveTo(t.clientX, t.clientY) }}
      onTouchEnd={() => setHover(null)}
    >
      <StaticLayers candles={candles} reveal={reveal} trades={trades} selected={selected} lo={lo} hi={hi} />

      {hover && hoverCandle && (
        <g pointerEvents="none">
          {/* crosshair lines */}
          <line x1={cx} y1={mT} x2={cx} y2={H - mB} stroke="var(--text-muted)" strokeWidth={0.6} strokeDasharray="3 3" opacity={0.9} />
          <line x1={mL} y1={hover.vy} x2={mL + innerW} y2={hover.vy} stroke="var(--text-muted)" strokeWidth={0.6} strokeDasharray="3 3" opacity={0.9} />

          {/* price tag on the right axis */}
          <rect x={mL + innerW} y={hover.vy - 8} width={mR} height={16} fill="var(--text)" rx={2} />
          <text x={mL + innerW + 4} y={hover.vy + 3.5} fontSize={9} fill="var(--bg-card)">{fmtPrice(hoverPrice)}</text>

          {/* time tag on the bottom axis (clamped so it stays inside the plot) */}
          <rect x={timeTagX} y={H - mB + 2} width={40} height={14} fill="var(--text)" rx={2} />
          <text x={timeTagX + 20} y={H - mB + 12} fontSize={9} fill="var(--bg-card)" textAnchor="middle">{hoverCandle[0]}</text>

          {/* OHLC readout panel, top-left */}
          <OHLCPanel candle={hoverCandle} />
        </g>
      )}
    </svg>
  )
}

// Top-left OHLC readout for the hovered bar. Monospace keeps the columns aligned.
function OHLCPanel({ candle }: { candle: Candle }) {
  const [time, o, h, l, c, v] = candle
  const up = c >= o
  const col = up ? 'var(--green)' : 'var(--red)'
  const delta = Math.round((c - o) * 100) / 100
  const sign = delta >= 0 ? '+' : ''
  return (
    <g fontFamily="ui-monospace, monospace">
      <rect x={mL + 2} y={mT + 2} width={440} height={18} rx={3} fill="var(--bg)" opacity={0.85} stroke="var(--border)" strokeWidth={0.5} />
      <text x={mL + 8} y={mT + 14.5} fontSize={9.5} fill="var(--text)">
        <tspan fontWeight={700}>{time}</tspan>
        <tspan dx={10} fill="var(--text-muted)">O</tspan><tspan dx={2} fill={col}>{fmtPrice(o)}</tspan>
        <tspan dx={8} fill="var(--text-muted)">H</tspan><tspan dx={2} fill={col}>{fmtPrice(h)}</tspan>
        <tspan dx={8} fill="var(--text-muted)">L</tspan><tspan dx={2} fill={col}>{fmtPrice(l)}</tspan>
        <tspan dx={8} fill="var(--text-muted)">C</tspan><tspan dx={2} fill={col}>{fmtPrice(c)}</tspan>
        <tspan dx={8} fill="var(--text-muted)">V</tspan><tspan dx={2} fill="var(--text)">{v.toLocaleString('en-US')}</tspan>
        <tspan dx={8} fill={col}>{sign}{fmtPrice(delta)}</tspan>
      </text>
    </g>
  )
}
