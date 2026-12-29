// Coach insights: plain-language findings about the trades given, ranked by the money
// involved — "Trades right after a loss lost $1,240", "MNQ · Friday lost $5,853",
// "You hold losers 3× longer than winners". Rule-based and pure (no AI, no network):
// every number is computed from the trades, so it's reproducible and never invented.

import { computeBehavior, LATE_TRADE_NUMBER, REENTRY_MINUTES } from './behavior'
import { breakdownBy, summarize, type Bucket } from './breakdown'
import { computeMistakeStats, type ReviewFields } from './mistakes'
import { newsDayBreakdown, type MarketCalendar } from './marketCalendar'
import { computeCombos, hourLabel, holdMinutes, type Combo, type ComboTrade } from './combos'
import { tradingDate } from './risk'
import { sessionFor, sessionLabel } from './sessions'
import { parseRating } from './rating'
import { dayLabel } from './weekly'

export interface InsightTrade extends ComboTrade, ReviewFields {
  fees?: number | null
  gross_pnl?: number | null
  rating?: number | null
}

export interface Insight {
  id: string
  tone: 'bad' | 'good'
  title: string
  detail: string
  action?: string
  impact: number   // dollars at stake (≥ 0): ranks the list
  keys: string[]   // what it's about — two insights sharing a key aren't both shown
}

export const usd = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`
export const signedUsd = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${usd(n)}`
const pct = (wins: number, count: number) => (count ? `${Math.round((wins / count) * 100)}%` : '—')
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const fmtMin = (m: number) => (m < 1 ? `${Math.round(m * 60)} s` : m < 90 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`)

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

// The rest of the trades once a subset is taken out (subset ⊆ all).
const rest = (all: Bucket, part: { count: number; wins: number; netPnl: number }) => {
  const count = all.count - part.count
  const net = Math.round((all.netPnl - part.netPnl) * 100) / 100
  return { count, wins: all.wins - part.wins, netPnl: net, avgPnl: count ? net / count : 0 }
}

// Keys a combination shares with the single-attribute insights, so "MNQ · Friday" and
// "Fridays lost $X" aren't both shown.
function comboKeys(c: Combo, prefix = ''): string[] {
  return c.dims.map((d, i) => {
    const v = c.values[i]
    if (d === 'hour' || d === 'session') return `${prefix}time`
    if (d === 'tradeNumber' || d === 'previous') return `${prefix}seq:${v}`
    return `${prefix}${d}:${v}`
  })
}

export interface InsightOptions {
  calendar: MarketCalendar // news days (lib/marketCalendar; pages load it on the server)
  minTrades?: number // smallest group worth a finding (default 5; a single week uses fewer)
}

export function computeInsights(trades: InsightTrade[], opts: InsightOptions): Insight[] {
  const min = opts.minTrades ?? 5
  const closed = trades.filter(t => t.net_pnl != null)
  if (closed.length < Math.max(2 * min, 6)) return []
  const all = summarize(closed.map(t => t.net_pnl as number))
  const bad: Insight[] = []
  const good: Insight[] = []
  // A group is a finding only when it does CLEARLY worse (or better) per trade than
  // everything else — by a fifth of a typical trade's size. Otherwise "MNQ lost $500"
  // just means most trades are MNQ in a losing stretch.
  const margin = 0.2 * (closed.reduce((s, t) => s + Math.abs(t.net_pnl as number), 0) / closed.length)
  const worse = (g: { count: number; wins: number; netPnl: number }) => {
    const o = rest(all, g)
    return g.netPnl < 0 && o.count > 0 && g.netPnl / g.count <= o.avgPnl - margin
  }
  const better = (g: { count: number; wins: number; netPnl: number }) => {
    const o = rest(all, g)
    return g.netPnl > 0 && o.count > 0 && g.netPnl / g.count >= o.avgPnl + margin
  }

  // ── Trade sequence: after a loss, quick re-entry, after 2+ losses, late trades ──
  const b = computeBehavior(closed)
  const seq: Insight[] = []
  const vsRest = (x: Bucket) => { const o = rest(b.baseline, x); return `Your other trades: ${pct(o.wins, o.count)} win rate, ${signedUsd(o.netPnl)}.` }
  if (b.afterLoss.count >= min && worse(b.afterLoss)) {
    seq.push({
      id: 'after-loss', tone: 'bad', impact: -b.afterLoss.netPnl, keys: ['seq:after-loss', 'seq:reentry', 'seq:tilt'],
      title: `Trades right after a loss lost ${usd(b.afterLoss.netPnl)}`,
      detail: `${plural(b.afterLoss.count, 'trade')} taken after a losing trade the same day: ${pct(b.afterLoss.wins, b.afterLoss.count)} win rate, ${signedUsd(b.afterLoss.netPnl)}. ${vsRest(b.afterLoss)}`,
      action: 'After a loss, step away before the next entry.',
    })
  }
  if (b.reentry.count >= Math.min(min, 3) && worse(b.reentry)) {
    seq.push({
      id: 'reentry', tone: 'bad', impact: -b.reentry.netPnl, keys: ['seq:reentry'],
      title: `Jumping back in within ${REENTRY_MINUTES} min of a loss cost ${usd(b.reentry.netPnl)}`,
      detail: `${plural(b.reentry.count, 'trade')} opened within ${REENTRY_MINUTES} minutes of a losing trade closing: ${pct(b.reentry.wins, b.reentry.count)} win rate, ${signedUsd(b.reentry.netPnl)}.`,
      action: `Wait ${REENTRY_MINUTES} minutes after a loss before you re-enter.`,
    })
  }
  if (b.afterLossStreak.count >= Math.min(min, 3) && worse(b.afterLossStreak)) {
    seq.push({
      id: 'tilt', tone: 'bad', impact: -b.afterLossStreak.netPnl, keys: ['seq:tilt'],
      title: `After 2+ losses in a row, you lost another ${usd(b.afterLossStreak.netPnl)}`,
      detail: `${plural(b.afterLossStreak.count, 'trade')} taken after 2 or more straight losses that day: ${pct(b.afterLossStreak.wins, b.afterLossStreak.count)} win rate, ${signedUsd(b.afterLossStreak.netPnl)}.`,
      action: 'Stop for the day after 2 losses in a row.',
    })
  }
  // A specific pattern that explains most of the general one replaces it (it's the
  // more actionable rule: "wait 10 minutes" beats "be careful after losses").
  const general = seq.find(i => i.id === 'after-loss')
  if (general && seq.some(i => i.id !== 'after-loss' && i.impact >= 0.6 * general.impact)) seq.splice(seq.indexOf(general), 1)
  bad.push(...seq)

  if (b.lateTrades.count >= min && worse(b.lateTrades)) {
    const o = rest(b.baseline, b.lateTrades)
    bad.push({
      id: 'late', tone: 'bad', impact: -b.lateTrades.netPnl, keys: ['seq:late'],
      title: `Trade #${LATE_TRADE_NUMBER}+ of the day lost ${usd(b.lateTrades.netPnl)}`,
      detail: `${plural(b.lateTrades.count, 'trade')} past your ${LATE_TRADE_NUMBER - 1}th of a day: ${pct(b.lateTrades.wins, b.lateTrades.count)} win rate, ${signedUsd(b.lateTrades.netPnl)}. Trades 1–${LATE_TRADE_NUMBER - 1}: ${signedUsd(o.netPnl)}.`,
      action: `Cap the day at ${LATE_TRADE_NUMBER - 1} trades.`,
    })
  }

  // ── When: worst hour or session (one of them), worst weekday ──
  const worstOf = (rows: ReturnType<typeof breakdownBy>) =>
    rows.filter(r => r.key !== '' && r.count >= min && worse(r)).sort((x, y) => x.netPnl - y.netPnl)[0]
  const hour = worstOf(breakdownBy(closed, t => hourLabel(t.time)))
  const session = worstOf(breakdownBy(closed, t => { const s = t.session || sessionFor(t.time, t.date); return s ? sessionLabel(s) : null }))
  const when = hour && (!session || hour.netPnl <= session.netPnl * 0.6) ? { row: hour, kind: 'hour' } : session ? { row: session, kind: 'session' } : null
  if (when) {
    const o = rest(all, when.row)
    bad.push({
      id: `time:${when.row.key}`, tone: 'bad', impact: -when.row.netPnl, keys: ['time'],
      title: when.kind === 'hour' ? `Your ${when.row.label} trades lost ${usd(when.row.netPnl)}` : `The ${when.row.label} session lost ${usd(when.row.netPnl)}`,
      detail: `${plural(when.row.count, 'trade')}: ${when.row.winRate}% win rate, ${signedUsd(when.row.netPnl)}. Everything else: ${signedUsd(o.netPnl)}.`,
      action: when.kind === 'hour' ? 'Sit this hour out for two weeks and compare.' : 'Trade this session smaller, or skip it.',
    })
  }
  const weekday = worstOf(breakdownBy(closed, t => WEEKDAYS[new Date(`${tradingDate(t.date, t.time)}T12:00:00Z`).getUTCDay()]))
  if (weekday) {
    bad.push({
      id: `weekday:${weekday.label}`, tone: 'bad', impact: -weekday.netPnl, keys: [`weekday:${weekday.label}`],
      title: `${weekday.label}s lost ${usd(weekday.netPnl)}`,
      detail: `${plural(weekday.count, 'trade')} on ${weekday.label}s: ${weekday.winRate}% win rate, ${signedUsd(weekday.netPnl)}. Other days: ${signedUsd(rest(all, weekday).netPnl)}.`,
      action: `Look back at your ${weekday.label} trades — size down or trade fewer that day.`,
    })
  }

  // ── What: side, symbol ──
  const sides = breakdownBy(closed, t => (t.side === 'long' ? 'Long' : t.side === 'short' ? 'Short' : null)).filter(r => r.key !== '')
  const badSide = sides.filter(r => r.count >= min && worse(r)).sort((x, y) => x.netPnl - y.netPnl)[0]
  if (badSide && sides.length === 2) {
    const other = sides.find(r => r !== badSide)!
    bad.push({
      id: `side:${badSide.label}`, tone: 'bad', impact: -badSide.netPnl, keys: [`side:${badSide.label}`],
      title: `${badSide.label}s lost ${usd(badSide.netPnl)}${other.netPnl > 0 ? ` while ${other.label.toLowerCase()}s made ${usd(other.netPnl)}` : ''}`,
      detail: `${plural(badSide.count, `${badSide.label.toLowerCase()} trade`)}: ${badSide.winRate}% win rate. ${plural(other.count, `${other.label.toLowerCase()} trade`)}: ${other.winRate}% win rate, ${signedUsd(other.netPnl)}.`,
      action: other.netPnl > 0 ? `Only take ${badSide.label.toLowerCase()}s on your best setups, or skip them for a while.` : undefined,
    })
  }
  const symbols = breakdownBy(closed, t => t.symbol?.trim().toUpperCase() || null).filter(r => r.key !== '')
  const badSym = symbols.length >= 2 ? worstOf(symbols) : undefined
  if (badSym) {
    bad.push({
      id: `symbol:${badSym.label}`, tone: 'bad', impact: -badSym.netPnl, keys: [`symbol:${badSym.label}`],
      title: `${badSym.label} lost ${usd(badSym.netPnl)}`,
      detail: `${plural(badSym.count, `${badSym.label} trade`)}: ${badSym.winRate}% win rate, ${signedUsd(badSym.netPnl)}. Your other symbols: ${signedUsd(rest(all, badSym).netPnl)}.`,
      action: `Paper-trade ${badSym.label} until it's profitable, or stick to what works.`,
    })
  }

  // ── News days ──
  const news = newsDayBreakdown(closed, opts.calendar)
  const normal = news.find(r => r.key === 'normal')
  const badNews = news.filter(r => r.key !== 'normal' && r.count >= Math.min(min, 3) && worse(r)).sort((x, y) => x.netPnl - y.netPnl)[0]
  if (badNews) {
    bad.push({
      id: `news:${badNews.key}`, tone: 'bad', impact: -badNews.netPnl, keys: ['news'],
      title: `${badNews.label}s lost ${usd(badNews.netPnl)}`,
      detail: `${plural(badNews.count, 'trade')} on ${badNews.label}s: ${badNews.winRate}% win rate, ${signedUsd(badNews.avgPnl)} a trade.${normal ? ` Normal days: ${signedUsd(normal.avgPnl)} a trade.` : ''}`,
      action: 'Stay flat into the release, or trade smaller on those days.',
    })
  }

  // ── Holding losers ──
  const holds = closed.map(t => ({ pnl: t.net_pnl as number, m: holdMinutes(t.time, t.exit_time) })).filter((h): h is { pnl: number; m: number } => h.m != null)
  const winH = holds.filter(h => h.pnl > 0), lossH = holds.filter(h => h.pnl < 0)
  if (winH.length >= min && lossH.length >= min) {
    const avg = (xs: { m: number }[]) => xs.reduce((s, x) => s + x.m, 0) / xs.length
    const w = avg(winH), l = avg(lossH)
    if (w > 0 && l >= 1.5 * w) {
      const longLosers = lossH.filter(h => h.m > w)
      const cost = longLosers.reduce((s, h) => s + h.pnl, 0)
      bad.push({
        id: 'hold', tone: 'bad', impact: -cost, keys: ['hold'],
        title: `You hold losers ${(l / w).toFixed(1)}× longer than winners`,
        detail: `Average losing trade: ${fmtMin(l)}. Average winner: ${fmtMin(w)}. ${plural(longLosers.length, 'loser')} held past ${fmtMin(w)} lost ${usd(cost)}.`,
        action: 'Respect your stop — a loser rarely improves with time.',
      })
    }
  }

  // ── A few big days ──
  const byDay = new Map<string, number>()
  for (const t of closed) { const d = tradingDate(t.date, t.time); byDay.set(d, (byDay.get(d) ?? 0) + (t.net_pnl as number)) }
  const red = [...byDay.entries()].filter(([, p]) => p < 0).sort((x, y) => x[1] - y[1])
  if (red.length >= 5) {
    const worst3 = red.slice(0, 3)
    const median = red[Math.floor(red.length / 2)][1]
    const excess = worst3.reduce((s, [, p]) => s + (p - median), 0)
    const redTotal = red.reduce((s, [, p]) => s + p, 0)
    const worstTotal = worst3.reduce((s, [, p]) => s + p, 0)
    if (worstTotal / redTotal >= 0.4 && excess < 0) {
      bad.push({
        id: 'worst-days', tone: 'bad', impact: -excess, keys: ['days'],
        title: `3 days caused ${Math.round((worstTotal / redTotal) * 100)}% of your red-day losses`,
        detail: `${worst3.map(([d]) => dayLabel(d)).join(', ')} lost ${usd(worstTotal)} together. A typical red day is ${usd(median)}.`,
        action: 'A hard daily loss limit keeps one bad day from erasing a good week.',
      })
    }
  }

  // ── Your own tags: mistakes, broken plan, low ratings ──
  if (closed.some(t => 'mistakes' in t || 'followed_plan' in t)) {
    const m = computeMistakeStats(closed)
    const top = m.byMistake[0]
    if (top && top.count >= 2 && top.netPnl < 0) {
      bad.push({
        id: `mistake:${top.key}`, tone: 'bad', impact: -top.netPnl, keys: [`mistake:${top.key}`],
        title: `Trades tagged “${top.label}” cost ${usd(top.netPnl)}`,
        detail: `${plural(top.count, 'trade')}, ${top.winRate}% win rate, ${signedUsd(top.netPnl)}.${m.byMistake.length > 1 ? ` All tagged mistakes: ${signedUsd(m.withMistakes.netPnl)}.` : ''}`,
        action: 'Write one rule that would have stopped the next one.',
      })
    }
    if (m.broke.count >= 2 && m.broke.netPnl < 0) {
      bad.push({
        id: 'plan', tone: 'bad', impact: -m.broke.netPnl, keys: ['plan'],
        title: `Breaking your plan cost ${usd(m.broke.netPnl)}`,
        detail: `${plural(m.broke.count, 'trade')} marked "didn't follow plan": ${pct(m.broke.wins, m.broke.count)} win rate, ${signedUsd(m.broke.netPnl)}.${m.followed.count ? ` Trades that followed it: ${signedUsd(m.followed.netPnl)}.` : ''}`,
        action: 'Before each entry, name the plan rule that allows it.',
      })
    }
  }
  const rated = closed.filter(t => parseRating(t.rating) != null)
  if (rated.length >= min) {
    const low = summarize(rated.filter(t => parseRating(t.rating)! <= 2).map(t => t.net_pnl as number))
    const high = summarize(rated.filter(t => parseRating(t.rating)! >= 4).map(t => t.net_pnl as number))
    if (low.count >= 2 && low.netPnl < 0) {
      bad.push({
        id: 'rating:low', tone: 'bad', impact: -low.netPnl, keys: ['rating:low'],
        title: `Trades you rated 1–2★ lost ${usd(low.netPnl)}`,
        detail: `${plural(low.count, 'low-rated trade')}: ${low.winRate}% win rate.${high.count ? ` Your 4–5★ trades: ${signedUsd(high.netPnl)} (${high.winRate}% win rate).` : ''}`,
        action: 'Your own ratings flag these — skip the setups you keep rating low.',
      })
    }
    if (high.count >= Math.min(min, 3) && high.netPnl > 0) {
      good.push({
        id: 'rating:high', tone: 'good', impact: high.netPnl, keys: ['good:rating'],
        title: `Well-executed trades (4–5★) made ${usd(high.netPnl)}`,
        detail: `${plural(high.count, 'trade')} you rated 4–5★: ${high.winRate}% win rate, ${signedUsd(high.avgPnl)} a trade.`,
        action: 'Clean execution pays — keep doing exactly that.',
      })
    }
  }

  // ── Fees ──
  const fees = closed.reduce((s, t) => s + (t.fees ?? 0), 0)
  const gross = closed.reduce((s, t) => s + (t.gross_pnl ?? 0), 0)
  if (fees > 0 && gross > 0 && all.netPnl < 0) {
    bad.push({
      id: 'fees', tone: 'bad', impact: fees, keys: ['fees'],
      title: `Fees turned a ${usd(gross)} gross profit into a loss`,
      detail: `You paid ${usd(fees)} in fees and commissions on ${plural(closed.length, 'trade')}, ending ${signedUsd(all.netPnl)} net.`,
      action: 'Fewer, better trades — or wider targets — keep more of each win.',
    })
  } else if (fees > 0 && gross > 0 && fees / gross >= 0.25) {
    bad.push({
      id: 'fees', tone: 'bad', impact: fees / 2, keys: ['fees'],
      title: `Fees took ${Math.round((fees / gross) * 100)}% of your gross profit`,
      detail: `${usd(fees)} in fees and commissions on ${usd(gross)} gross, over ${plural(closed.length, 'trade')}.`,
      action: 'Fewer, better trades — or wider targets — keep more of each win.',
    })
  }

  // ── Combinations: the worst (if it says something new) and the best ──
  const combos = computeCombos(closed, { calendar: opts.calendar, minTrades: min, top: 5 })
  const worstCombo = combos.worst.find(worse)
  if (worstCombo) {
    bad.push({
      id: `combo:${worstCombo.label}`, tone: 'bad', impact: -worstCombo.netPnl, keys: comboKeys(worstCombo),
      title: `${worstCombo.label} lost ${usd(worstCombo.netPnl)}`,
      detail: `${plural(worstCombo.count, 'trade')} match both: ${worstCombo.winRate}% win rate, ${signedUsd(worstCombo.avgPnl)} a trade.`,
      action: 'Skip this combination or cut size there.',
    })
  }
  const bestCombo = combos.best.find(better)
  if (bestCombo) {
    good.push({
      id: `combo:${bestCombo.label}`, tone: 'good', impact: bestCombo.netPnl, keys: comboKeys(bestCombo, 'good:'),
      title: `Your edge: ${bestCombo.label}, ${signedUsd(bestCombo.netPnl)}`,
      detail: `${plural(bestCombo.count, 'trade')}: ${bestCombo.winRate}% win rate, ${signedUsd(bestCombo.avgPnl)} a trade.`,
      action: 'Do more of this — it is your best-paying pattern.',
    })
  }

  return [...pick(bad), ...pick(good)]
}

// Largest first; skip any insight about something an earlier pick already covers.
function pick(list: Insight[]): Insight[] {
  const used = new Set<string>()
  const out: Insight[] = []
  for (const i of [...list].sort((a, b) => b.impact - a.impact || a.id.localeCompare(b.id))) {
    if (i.impact <= 0) continue
    if (i.keys.some(k => used.has(k))) continue
    out.push(i)
    i.keys.forEach(k => used.add(k))
  }
  return out
}

// The few to headline: the biggest leaks, then the best thing that's working.
export function topInsights(all: Insight[], bad = 3, good = 1): Insight[] {
  return [...all.filter(i => i.tone === 'bad').slice(0, bad), ...all.filter(i => i.tone === 'good').slice(0, good)]
}
