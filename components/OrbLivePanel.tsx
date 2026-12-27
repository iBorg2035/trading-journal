'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Crosshair } from 'lucide-react'
import { clockET, clockOf, LAST_CHECK, type Odds, type OrbView } from '@/lib/orbLive'

// Live 9-10am ET range on MNQ (app/api/market/orb-live, lib/orbLive.ts): the range, where price
// is, and the odds of reaching the side not yet traded. Refreshes every minute while visible;
// the odds move at each 15-minute check from 10:15 to 11:30 ET, then stay at the 11:30 numbers.
const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }
const px = (x: number | null | undefined) => (x == null ? '–' : x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const pct = (x: number | null) => (x == null ? '–' : `${Math.round(x)}%`)

function OddsRow({ label, level, odds, reachedAt }: { label: string; level: number; odds: Odds; reachedAt: number | null }) {
  if (reachedAt) {
    return (
      <div className="flex items-baseline justify-between gap-3 py-1.5" style={{ borderTop: '1px solid var(--border)' }}>
        <p className="text-sm font-medium">{label} <span className="font-normal" style={muted}>{px(level)}</span></p>
        <p className="text-sm font-semibold">Reached {clockOf(reachedAt)}</p>
      </div>
    )
  }
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5" style={{ borderTop: '1px solid var(--border)' }}>
      <div>
        <p className="text-sm font-medium">{label} <span className="font-normal" style={muted}>{px(level)}</span></p>
        <p className="text-xs" style={muted}>
          Last 12 months: {pct(odds.recentPct)} ({odds.recentHits} of {odds.recentN} closest days) · every day like this: {pct(odds.basePct)} of {odds.baseN}
        </p>
      </div>
      <p className="text-2xl font-semibold tabular-nums" title={`${odds.hits} of the ${odds.n} most similar days since 2021`}>{pct(odds.pct)}</p>
    </div>
  )
}

// A horizontal bar from the range low to the high with price marked (clamped half a width outside).
function RangeBar({ low, high, price }: { low: number; high: number; price: number }) {
  const w = high - low
  const x = Math.max(-0.5, Math.min(1.5, (price - low) / w))
  const left = `${((x + 0.5) / 2) * 100}%`
  return (
    <div className="relative h-8 my-2" aria-hidden>
      <div className="absolute top-3 h-2 rounded" style={{ left: '25%', width: '50%', background: 'color-mix(in srgb, var(--purple) 25%, transparent)', border: '1px solid var(--purple)' }} />
      <div className="absolute top-2.5 h-3 w-px" style={{ left: '50%', background: 'var(--purple)' }} />
      <div className="absolute top-0 h-8 w-0.5 rounded" style={{ left, background: 'var(--text)' }} />
      <span className="absolute top-6 text-[10px] -translate-x-1/2" style={{ left: '25%', ...muted }}>low</span>
      <span className="absolute top-6 text-[10px] -translate-x-1/2" style={{ left: '75%', ...muted }}>high</span>
    </div>
  )
}

export default function OrbLivePanel() {
  const [view, setView] = useState<OrbView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ageMin, setAgeMin] = useState<number | null>(null) // how old the newest bar was when fetched

  useEffect(() => {
    let alive = true
    const load = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const res = await fetch('/api/market/orb-live', { cache: 'no-store' })
        const body = await res.json()
        if (!alive) return
        if (!res.ok) { setError(body?.error ?? `error ${res.status}`); return }
        setView(body); setError(null)
        setAgeMin(body.lastBar ? Math.round((Date.now() / 1000 - body.lastBar) / 60) : null)
      } catch { if (alive) setError('could not reach the journal') }
    }
    load()
    const id = setInterval(load, 60_000)
    document.addEventListener('visibilitychange', load)
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', load) }
  }, [])

  return <OrbLiveCard view={view} error={error} ageMin={ageMin} />
}

// The card itself, given a view (also rendered directly by tests and previews).
export function OrbLiveCard({ view, error, ageMin }: { view: OrbView | null; error: string | null; ageMin: number | null }) {
  if (!view && !error) return null
  if (view && (view.phase === 'before' || view.phase === 'no-data')) return null

  const r = view?.range
  const st = view?.latest ?? view?.state
  const taken = st ? [st.highAt && `high reached ${clockOf(st.highAt)}`, st.lowAt && `low reached ${clockOf(st.lowAt)}`].filter(Boolean) : []

  return (
    <section className="rounded-xl p-5 mb-6" style={card} aria-labelledby="orb-live">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h3 id="orb-live" className="font-semibold flex items-center gap-2">
          <Crosshair size={16} style={{ color: 'var(--purple)' }} /> MNQ 9–10am range{view?.phase === 'closed' ? ': today' : ', live'}
        </h3>
        {view?.price != null && (
          <p className="text-sm tabular-nums">
            {px(view.price)} <span className="text-xs" style={muted}>at {view.lastBar ? clockOf(view.lastBar) : ''} ET{ageMin != null && ageMin > 20 && view.phase !== 'closed' ? ` (${ageMin} min old)` : ''}</span>
          </p>
        )}
      </div>
      {error && <p className="text-sm mt-2" style={muted}>Live range unavailable: {error}</p>}

      {view && r && (
        <>
          <p className="text-sm mt-1" style={muted}>
            High {px(r.high)} · mid {px(r.mid)} · low {px(r.low)} · {Math.round(r.width)} pts wide
            {view.phase === 'forming' ? ' so far (the range runs 9:00–10:00 ET)' : ''}
          </p>
          {view.price != null && view.phase !== 'forming' && <RangeBar low={r.low} high={r.high} price={view.phase === 'closed' && view.close != null ? view.close : view.price} />}
          {view.phase !== 'forming' && (
            <p className="text-sm">
              {taken.length ? `Since 10:00: ${taken.join(', ')}.` : 'Neither side reached since 10:00.'}
              {view.phase === 'closed' && view.close != null ? ` Closed at ${px(view.close)}.` : ''}
            </p>
          )}
          {view.phase === 'waiting' && <p className="text-xs mt-2" style={muted}>The first odds come at the 10:15 ET check.</p>}
          {view.phase === 'live' && view.check != null && (
            <div className="mt-3">
              <p className="text-xs mb-1" style={muted}>
                Odds of reaching by 4pm, as of the {clockET(view.check)} ET check{view.check === LAST_CHECK ? ' (the last one: odds stop at 11:30)' : ''}:
              </p>
              {view.odds.high && <OddsRow label="The high" level={r.high} odds={view.odds.high} reachedAt={view.latest?.highAt ?? null} />}
              {view.odds.low && <OddsRow label="The low" level={r.low} odds={view.odds.low} reachedAt={view.latest?.lowAt ?? null} />}
              {!view.odds.high && !view.odds.low && <p className="text-sm">Both sides have traded: nothing left to reach.</p>}
            </div>
          )}
          <p className="text-xs mt-3" style={muted}>
            Big number: the {view.odds.high?.n ?? view.odds.low?.n ?? 50} most similar days since {view.table.from.slice(0, 4)} at the same check
            (same sides already taken, similar spot in the range, similar near-miss). Prices from Yahoo, about 10 minutes behind;
            odds update every 15 minutes from 10:15 to 11:30. Tested walk-forward: in the last 12 months the middle odds ran high
            (about 49% predicted, 39% came true), so weigh the last-12-months number too. Not a trade signal. More on the <Link href="/stats" className="underline">Stats</Link> tab.
          </p>
        </>
      )}
    </section>
  )
}
