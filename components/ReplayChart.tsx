'use client'

import { useEffect, useRef } from 'react'
import {
  createChart, createSeriesMarkers, CandlestickSeries, LineStyle,
  type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type IPriceLine, type SeriesMarker, type Time, type UTCTimestamp,
} from 'lightweight-charts'
import { etOffsetSec, type Candle } from '@/lib/replay'

export interface ChartMarker {
  time: number // UTC epoch of the candle the marker belongs to
  position: 'aboveBar' | 'belowBar' | 'atPriceMiddle'
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square'
  color: string
  text?: string
  price?: number
}

export interface ChartLine { key: string; price: number; color: string; title: string; dashed?: boolean }

// Lightweight Charts shows times as UTC. Shifting every timestamp by the ET offset
// makes the axis read in New York time (DST-correct, offset looked up per bar).
const toChartTime = (t: number) => (t + etOffsetSec(t)) as UTCTimestamp

function cssVar(name: string, fallback: string) {
  if (typeof window === 'undefined') return fallback
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

// The chart is drawn on a canvas, which can't read var(--green) and the like by itself.
const paint = (color: string) => color.replace(/^var\((--[\w-]+)\)$/, (_, name) => cssVar(name, '#9ca3af'))

export default function ReplayChart({ candles, dataKey, markers, lines }: {
  candles: Candle[]
  dataKey: string // changes when the day or timeframe changes -> full redraw + reframe
  markers: ChartMarker[]
  lines: ChartLine[]
}) {
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const markerApi = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const priceLines = useRef<IPriceLine[]>([])
  const drawn = useRef<{ key: string; len: number; lastTime: number }>({ key: '', len: 0, lastTime: 0 })

  useEffect(() => {
    if (!box.current) return
    const text = cssVar('--text-muted', '#9ca3af')
    const border = cssVar('--border', '#27272a')
    const up = cssVar('--green', '#4ade80'), down = cssVar('--red', '#f87171')
    const c = createChart(box.current, {
      autoSize: true,
      layout: { background: { color: cssVar('--bg-card', '#111113') }, textColor: text, fontSize: 11 },
      grid: { vertLines: { color: border }, horzLines: { color: border } },
      rightPriceScale: { borderColor: border },
      timeScale: { borderColor: border, timeVisible: true, secondsVisible: false, rightOffset: 6 },
      crosshair: { mode: 0 },
    })
    const s = c.addSeries(CandlestickSeries, {
      upColor: up, downColor: down, borderUpColor: up, borderDownColor: down,
      wickUpColor: up, wickDownColor: down, priceLineVisible: false,
    })
    chart.current = c
    series.current = s
    markerApi.current = createSeriesMarkers(s, [])
    return () => { c.remove(); chart.current = null; series.current = null; markerApi.current = null; priceLines.current = [] }
  }, [])

  // Candles: append/update in place while stepping forward; full redraw on a jump
  // back, a new day or a new timeframe.
  useEffect(() => {
    const s = series.current
    if (!s) return
    const d = drawn.current
    const last = candles[candles.length - 1]
    const forward = d.key === dataKey && candles.length >= d.len && d.len > 0 &&
      candles[d.len - 1]?.time === d.lastTime
    if (forward) {
      for (let i = Math.max(0, d.len - 1); i < candles.length; i++) {
        const k = candles[i]
        s.update({ time: toChartTime(k.time), open: k.open, high: k.high, low: k.low, close: k.close })
      }
    } else {
      s.setData(candles.map(k => ({ time: toChartTime(k.time), open: k.open, high: k.high, low: k.low, close: k.close })))
      if (d.key !== dataKey && candles.length) {
        chart.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, candles.length - 120), to: candles.length + 6 })
      }
    }
    drawn.current = { key: dataKey, len: candles.length, lastTime: last?.time ?? 0 }
  }, [candles, dataKey])

  const markerKey = JSON.stringify(markers)
  useEffect(() => {
    markerApi.current?.setMarkers(markers.map(m => ({ ...m, color: paint(m.color), time: toChartTime(m.time) })) as SeriesMarker<Time>[])
    // markerKey captures the contents; the array identity changes every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markerKey])

  const lineKey = JSON.stringify(lines)
  useEffect(() => {
    const s = series.current
    if (!s) return
    for (const pl of priceLines.current) s.removePriceLine(pl)
    priceLines.current = lines.map(l => s.createPriceLine({
      price: l.price, color: paint(l.color), title: l.title, lineWidth: 1,
      lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid, axisLabelVisible: true,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineKey])

  return <div ref={box} className="w-full h-full" />
}
