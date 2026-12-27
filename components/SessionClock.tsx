'use client'

import { useSyncExternalStore } from 'react'
import { marketClock } from '@/lib/sessionClock'

// Re-render every 30 s. The snapshot is a 30-second tick number, so React sees a
// stable value between ticks; the server snapshot is null (no clock on the server),
// so hydration renders nothing and the clock appears right after.
const subscribe = (onChange: () => void) => { const id = setInterval(onChange, 15_000); return () => clearInterval(id) }
const tick = () => Math.floor(Date.now() / 30_000)
const noTick = () => null

const RED = 'var(--red)', GREEN = 'var(--green)', MUTED = 'var(--text-muted)'

// The market session right now (ET), red when it's one your Trading Plan says you
// don't trade. `compact`: one short line for the phone top bar.
export default function SessionClock({ blocked = [], compact = false }: { blocked?: string[]; compact?: boolean }) {
  const t = useSyncExternalStore(subscribe, tick, noTick)
  if (t == null) return null
  const c = marketClock(new Date(t * 30_000), blocked)
  const color = !c.open ? MUTED : c.blocked ? RED : GREEN
  const full = !c.open
    ? `${c.title} · ${c.next}`
    : c.blocked
      ? `${c.title} session — not one you trade${c.next ? `. Next: ${c.next}` : ''}`
      : `${c.title} session until ${c.until}${c.earlyClose ? ' (early close)' : ''}`
  const dot = <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full shrink-0" style={{ background: c.open ? color : 'transparent', border: `1.5px solid ${color}` }} />

  if (compact) {
    return (
      <span className="flex items-center gap-1.5 min-w-0 text-xs font-medium" title={full} aria-label={full} style={{ color: c.open ? color : MUTED }}>
        {dot}
        <span className="truncate">{c.open ? c.title : 'Closed'}{c.blocked ? ' · no-trade' : ''}</span>
      </span>
    )
  }
  return (
    <div className="text-sm space-y-0.5" aria-live="polite">
      <p className="flex items-center gap-2 font-medium" style={{ color: c.open ? (c.blocked ? RED : 'var(--text)') : MUTED }}>
        {dot}
        {c.title}{c.open && !c.blocked && <span className="font-normal" style={{ color: MUTED }}>· until {c.until}</span>}
      </p>
      {c.open && c.blocked && <p className="text-xs" style={{ color: RED }}>Not a session you trade{c.next ? ` · next: ${c.next}` : ''}</p>}
      {c.open && !c.blocked && c.earlyClose && <p className="text-xs" style={{ color: 'var(--yellow)' }}>Early close today</p>}
      {!c.open && <p className="text-xs" style={{ color: MUTED }}>{c.next}</p>}
    </div>
  )
}
