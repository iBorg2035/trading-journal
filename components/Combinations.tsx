'use client'

import { useId, useMemo, useState } from 'react'
import { computeCombos, DEFAULT_MIN_TRADES, DIMENSIONS, type Combo, type ComboTrade } from '@/lib/combos'
import type { MarketCalendar } from '@/lib/marketCalendar'

const money = (n: number) => `${n >= 0 ? '+' : '-'}$${Math.abs(n).toFixed(2)}`
const MIN_OPTIONS = [3, 5, 10, 20]

function ComboList({ title, combos, empty }: { title: string; combos: Combo[]; empty: string }) {
  return (
    <div className="min-w-0">
      <h4 className="text-xs uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>{title}</h4>
      {combos.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{empty}</p>
      ) : (
        <ol className="space-y-2">
          {combos.map(c => (
            <li key={c.label} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="font-semibold">{c.label}</span>
                <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                  {c.count} trades · {c.winRate}% win rate · {money(c.avgPnl)} avg
                </span>
              </span>
              <span className="font-semibold shrink-0" style={{ color: c.netPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{money(c.netPnl)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

// Best and worst pairs of trade attributes (lib/combos) for the trades shown.
export default function Combinations({ trades, calendar }: { trades: ComboTrade[]; calendar: MarketCalendar }) {
  const [minTrades, setMinTrades] = useState(DEFAULT_MIN_TRADES)
  const id = useId()
  const result = useMemo(() => computeCombos(trades, { calendar, minTrades }), [trades, calendar, minTrades])
  const dimLabels = result.dimensions.map(k => DIMENSIONS.find(d => d.key === k)?.label ?? k)

  return (
    <section className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="text-sm font-semibold">Best &amp; Worst Combinations</h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Pairs of trade attributes — a combination can lose money even when each part looks fine on its own.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={id} className="text-xs" style={{ color: 'var(--text-muted)' }}>At least</label>
          <select id={id} value={minTrades} onChange={e => setMinTrades(Number(e.target.value))}
            className="px-2 py-1 text-sm rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }}>
            {MIN_OPTIONS.map(n => <option key={n} value={n}>{n} trades</option>)}
          </select>
        </div>
      </div>
      {result.dimensions.length < 2 ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Not enough variety in these trades to pair attributes yet.</p>
      ) : (
        <>
          <div className="grid gap-6 md:grid-cols-2">
            <ComboList title="Worst" combos={result.worst} empty={`No losing combination with ${minTrades}+ trades.`} />
            <ComboList title="Best" combos={result.best} empty={`No winning combination with ${minTrades}+ trades.`} />
          </div>
          <p className="text-xs mt-4" style={{ color: 'var(--text-muted)' }}>
            Compared: {dimLabels.join(', ')}. Combinations covering the same trades are shown once.
          </p>
        </>
      )}
    </section>
  )
}
