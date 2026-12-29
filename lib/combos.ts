// Best and worst COMBINATIONS: P&L for every pair of trade attributes (weekday × side,
// symbol × session, 2nd trade of the day × after a loss, ...), so "MNQ on Fridays lost
// $5,853" surfaces even when neither "MNQ" nor "Friday" looks bad on its own. Pure.

import { summarize, normaliseKey, type Bucket } from './breakdown'
import { walkSequence, type SequenceTrade } from './behavior'
import { tradingDate } from './risk'
import { sessionFor, sessionLabel } from './sessions'
import { newsEventsOn, isCovered, EVENT_LABEL, type MarketCalendar } from './marketCalendar'

export interface ComboTrade extends SequenceTrade {
  side: string
  symbol: string
  session?: string | null
  playbook?: string | null
  emotion?: string | null
}

export interface Dimension {
  key: string
  label: string
  family?: string // pairs within one family are skipped (hour × session says nothing new)
}

export const DIMENSIONS: Dimension[] = [
  { key: 'symbol', label: 'Symbol' },
  { key: 'side', label: 'Side' },
  { key: 'weekday', label: 'Weekday' },
  { key: 'hour', label: 'Hour', family: 'time' },
  { key: 'session', label: 'Session', family: 'time' },
  { key: 'tradeNumber', label: 'Trade # of day' },
  { key: 'previous', label: 'Previous trade' },
  { key: 'hold', label: 'Hold time' },
  { key: 'news', label: 'News' },
  { key: 'playbook', label: 'Playbook' },
  { key: 'emotion', label: 'Emotion' },
  // Not rating or mistakes: they're judged AFTER the trade, largely by how it went,
  // so pairing them with everything just re-sorts winners and losers.
]

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const EMOTIONS: Record<string, string> = { great: 'Felt great', good: 'Felt good', neutral: 'Felt neutral', bad: 'Felt bad', terrible: 'Felt terrible' }

export function hourLabel(time: string | null | undefined): string | null {
  if (!time) return null
  const h = parseInt(time.slice(0, 2), 10)
  if (Number.isNaN(h)) return null
  const next = (h + 1) % 24
  const fmt = (x: number) => (x === 0 ? '12am' : x === 12 ? '12pm' : x > 12 ? `${x - 12}pm` : `${x}am`)
  return `${fmt(h)}–${fmt(next)}`
}

// Minutes held (wrapping past midnight), or null without both times.
export function holdMinutes(time: string | null | undefined, exit: string | null | undefined): number | null {
  if (!time || !exit) return null
  const m = (s: string) => { const [h, mi, se] = s.split(':').map(Number); return h * 60 + mi + (se || 0) / 60 }
  let d = m(exit) - m(time)
  if (d < 0) d += 1440
  return Number.isFinite(d) ? d : null
}

export function holdLabel(mins: number | null): string | null {
  if (mins == null) return null
  if (mins < 1) return 'Held < 1 min'
  if (mins < 5) return 'Held 1–5 min'
  if (mins < 15) return 'Held 5–15 min'
  if (mins < 60) return 'Held 15–60 min'
  return 'Held 1 h+'
}

const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`)

// Every attribute value of every closed trade, by dimension key. Values are display
// labels; null = the trade has no value for that dimension (left out of its pairs).
// `calendar`: the news days (lib/marketCalendar) — days it doesn't cover get no value.
export function attributes<T extends ComboTrade>(trades: T[], calendar: MarketCalendar): Map<T, Record<string, string | null>> {
  const out = new Map<T, Record<string, string | null>>()
  walkSequence(trades, (t, { n, streak }) => {
    const day = tradingDate(t.date, t.time)
    const kinds = isCovered(calendar, day) ? [...new Set(newsEventsOn(calendar, day).map(e => e.kind))] : null
    const session = t.session || sessionFor(t.time, t.date)
    out.set(t, {
      symbol: t.symbol?.trim().toUpperCase() || null,
      side: t.side === 'long' ? 'Long' : t.side === 'short' ? 'Short' : null,
      weekday: WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()],
      hour: hourLabel(t.time),
      session: session ? sessionLabel(session) : null,
      tradeNumber: `${n >= 6 ? '6th+' : ordinal(n)} trade of day`,
      previous: n === 1 ? 'First trade of day' : streak > 0 ? 'After a win' : streak < 0 ? (streak <= -2 ? 'After 2+ losses' : 'After a loss') : 'After breakeven',
      hold: holdLabel(holdMinutes(t.time, t.exit_time)),
      // Only actual news days: "No-news day" is most days, so pairing it with X just
      // repeats X.
      news: kinds?.length ? `${kinds.map(k => EVENT_LABEL[k]).join(' + ')} day` : null,
      playbook: t.playbook?.trim() ? t.playbook.trim().replace(/\s+/g, ' ') : null,
      emotion: t.emotion ? EMOTIONS[t.emotion] ?? null : null,
    })
  })
  return out
}

export interface Combo extends Bucket {
  dims: [string, string]    // dimension keys
  values: [string, string]  // display values
  label: string             // "MNQ · Friday"
}

export interface ComboResult {
  best: Combo[]
  worst: Combo[]
  dimensions: string[]      // dimension keys that had 2+ values (the ones paired)
  pairsChecked: number
}

export const DEFAULT_MIN_TRADES = 5

export function computeCombos<T extends ComboTrade>(trades: T[], opts: { calendar: MarketCalendar; minTrades?: number; top?: number; maxPerValue?: number }): ComboResult {
  const minTrades = opts.minTrades ?? DEFAULT_MIN_TRADES
  const top = opts.top ?? 5
  const maxPerValue = opts.maxPerValue ?? 2
  const attrs = attributes(trades, opts.calendar)

  // Only dimensions with 2+ distinct values say anything ("Symbol: MNQ" for every
  // trade would just repeat the other dimension's row).
  const dims = DIMENSIONS.filter(d => {
    const seen = new Set<string>()
    for (const a of attrs.values()) { const v = a[d.key]; if (v != null) seen.add(normaliseKey(v)) }
    return seen.size >= 2
  })

  const groups = new Map<string, { dims: [string, string]; values: [string, string]; pnls: number[]; ids: number[] }>()
  const index = new Map<T, number>([...attrs.keys()].map((t, i) => [t, i]))
  let pairsChecked = 0
  for (let i = 0; i < dims.length; i++) {
    for (let j = i + 1; j < dims.length; j++) {
      const a = dims[i], b = dims[j]
      if (a.family && a.family === b.family) continue
      pairsChecked++
      for (const [t, at] of attrs) {
        const va = at[a.key], vb = at[b.key]
        if (va == null || vb == null) continue
        const k = `${a.key}=${va}|${b.key}=${vb}`
        let g = groups.get(k)
        if (!g) { g = { dims: [a.key, b.key], values: [va, vb], pnls: [], ids: [] }; groups.set(k, g) }
        g.pnls.push(t.net_pnl as number)
        g.ids.push(index.get(t)!)
      }
    }
  }

  // Different pairs often name the SAME trades ("MNQ · Friday", "Long · Friday" and
  // "Friday · 10am" when every Friday trade was a 10am MNQ long). Keep one label per
  // set of trades: the first generated, i.e. the most basic dimensions (DIMENSIONS
  // order), so it reads "MNQ · Friday" rather than "Friday · 10am–11am".
  const seenSets = new Set<string>()
  const combos: Combo[] = []
  for (const g of groups.values()) {
    if (g.pnls.length < minTrades) continue
    const sig = g.ids.join(',')
    if (seenSets.has(sig)) continue
    seenSets.add(sig)
    combos.push({ dims: g.dims, values: g.values, label: `${g.values[0]} · ${g.values[1]}`, ...summarize(g.pnls) })
  }

  // Greedy pick with variety: one attribute value (e.g. "Friday") appears in at most
  // `maxPerValue` picks, so the list isn't five slices of the same bad day.
  const pick = (sorted: Combo[]) => {
    const used = new Map<string, number>()
    const out: Combo[] = []
    for (const c of sorted) {
      if (out.length >= top) break
      const ks = c.dims.map((d, i) => `${d}=${c.values[i]}`)
      if (ks.some(k => (used.get(k) ?? 0) >= maxPerValue)) continue
      out.push(c)
      for (const k of ks) used.set(k, (used.get(k) ?? 0) + 1)
    }
    return out
  }
  // A big group that's merely average ("MNQ · Long" when most trades are MNQ longs)
  // isn't a finding: worst must do worse per trade than average, best better.
  const closedPnls = [...attrs.keys()].map(t => t.net_pnl as number)
  const avg = closedPnls.length ? closedPnls.reduce((s, p) => s + p, 0) / closedPnls.length : 0
  const byLabel = (a: Combo, b: Combo) => a.label.localeCompare(b.label)
  return {
    worst: pick(combos.filter(c => c.netPnl < 0 && c.avgPnl < avg).sort((a, b) => a.netPnl - b.netPnl || byLabel(a, b))),
    best: pick(combos.filter(c => c.netPnl > 0 && c.avgPnl > avg).sort((a, b) => b.netPnl - a.netPnl || byLabel(a, b))),
    dimensions: dims.map(d => d.key),
    pairsChecked,
  }
}
