// What goes on the shareable P&L image (components/ShareImageButton draws it).
// Pure, so the text is testable. Nothing identifying goes on the card: no account
// names or numbers, no symbols, just the range label and the stats.

import { rangeStats, type CompareTrade } from './compare'
import { tradingDate } from './risk'

export interface ShareCardModel {
  label: string
  headline: string        // big number: net P&L, or win rate when amounts are hidden
  headlineTone: 'up' | 'down' | 'flat'
  sub: string
  cells: { label: string; value: string }[]
  curve: number[]         // cumulative net P&L after each trade, in time order
  days: number[]          // net P&L per trading day, in order (last 60)
}

const money = (n: number) => `$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${money(n)}`

export function shareCardModel(trades: CompareTrade[], label: string, hideAmounts: boolean): ShareCardModel {
  const s = rangeStats(trades)
  const ordered = trades
    .filter(t => t.net_pnl != null)
    .map((t, i) => ({ t, i, k: `${tradingDate(t.date, t.time)} ${t.date} ${t.time ?? ''}` }))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i))
  let cum = 0
  const curve = ordered.map(({ t }) => (cum += t.net_pnl as number))
  const tone = s.netPnl > 0 ? 'up' : s.netPnl < 0 ? 'down' : 'flat'
  const pf = s.profitFactor == null ? (s.wins > 0 ? '∞' : '—') : s.profitFactor.toFixed(2)
  const cells = [
    { label: 'Trades', value: String(s.trades) },
    { label: 'Win rate', value: s.winRate == null ? '—' : `${s.winRate}%` },
    { label: 'Profit factor', value: pf },
    { label: 'Green days', value: s.days ? `${s.greenDays} of ${s.days}` : '—' },
  ]
  if (!hideAmounts) {
    cells.push(
      { label: 'Avg win', value: s.avgWin == null ? '—' : signed(s.avgWin) },
      { label: 'Avg loss', value: s.avgLoss == null ? '—' : signed(s.avgLoss) },
    )
  }
  return {
    label,
    headline: hideAmounts ? (s.winRate == null ? '—' : `${s.winRate}% win rate`) : signed(s.netPnl),
    headlineTone: tone,
    sub: hideAmounts ? `${tone === 'up' ? 'Green' : tone === 'down' ? 'Red' : 'Flat'} overall · amounts hidden` : 'Net P&L',
    cells,
    curve,
    days: s.dailyCurve.slice(-60).map(d => d.pnl),
  }
}

export const shareFileName = (label: string) =>
  `pnl-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'summary'}.png`
