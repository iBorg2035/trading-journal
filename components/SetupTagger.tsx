'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Tag } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { signedUsd, tradeTimes } from '@/lib/format'
import { tradingDate } from '@/lib/risk'
import { rowsOf, SETUPS, type Setup, type TaggableTrade } from '@/lib/setupTags'

// "Which setup was it?" on the Dashboard: one tap saves a trade's setup (lib/setupTags). A
// tagged trade stays put until the page is opened again, so nothing moves under your finger
// and a wrong tap can be fixed right there.
type Row = TaggableTrade & { symbol: string; side: string; exit_time: string | null; entry_qty?: number | null }

const FIRST = 3 // how many untagged trades show at a time
const muted = { color: 'var(--text-muted)' }
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })

export default function SetupTagger({ trades: given, accountNames }: { trades: Row[]; accountNames?: Record<string, string> }) {
  // Kept from when the page opened: a refresh would drop the trades just tagged.
  const [trades] = useState(given)
  const [picked, setPicked] = useState<Record<string, Setup>>({})
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null)
  const [all, setAll] = useState(false)
  if (trades.length === 0) return null

  const left = trades.filter(t => !picked[t.id])
  const next = new Set(left.slice(0, FIRST).map(t => t.id))
  const shown = all ? trades : trades.filter(t => picked[t.id] || next.has(t.id))

  async function pick(t: Row, setup: Setup) {
    const before = picked[t.id]
    const after = before === setup ? t.setup_tags ?? null : setup // tapping it again takes it off
    setBusy(b => ({ ...b, [t.id]: true }))
    setFailed(null)
    // Only where the tag is still what this page thinks it is, so a tag given somewhere
    // else in the meantime isn't overwritten.
    const rows = createClient().from('trades').update({ setup_tags: after }).in('id', rowsOf(t))
    const old = before ?? t.setup_tags ?? null
    const { data, error } = await (old == null ? rows.is('setup_tags', null) : rows.eq('setup_tags', old)).select('id')
    if (error || !data?.length) {
      setFailed({ id: t.id, text: error ? `Couldn't save: ${error.message}` : 'Not saved: this trade was changed somewhere else. Reload the page.' })
    } else {
      setPicked(p => {
        const rest = { ...p }
        if (before === setup) delete rest[t.id]
        else rest[t.id] = setup
        return rest
      })
    }
    setBusy(b => ({ ...b, [t.id]: false }))
  }

  return (
    <section aria-label="Which setup was it?" className="rounded-xl p-5 mb-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold flex items-center gap-2"><Tag size={14} style={{ color: 'var(--accent)' }} /> Which setup was it?</h3>
        <span className="text-xs" style={muted}>{left.length === 0 ? 'All done' : `${left.length} to go`}</span>
      </div>
      <p className="text-xs mt-1" style={muted}>One tap per trade, so Analytics can show which setups make you money. Tap again to undo.</p>
      <ul className="mt-3">
        {shown.map(t => (
          <li key={t.id} className="py-3" style={{ borderTop: '1px solid var(--border)' }}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
              <span className="font-medium">{day(t.date)}</span>
              <span style={muted}>
                {tradeTimes(t.time, t.exit_time)} · {t.side}{t.entry_qty ? ` ${Number(t.entry_qty)}` : ''} {t.symbol}
                {accountNames && t.account_id ? ` · ${accountNames[t.account_id]}` : ''}
              </span>
              <span className="font-semibold tabular-nums" style={{ color: Number(t.net_pnl) >= 0 ? 'var(--green)' : 'var(--red)' }}>{signedUsd(Number(t.net_pnl))}</span>
              <Link prefetch={false} href={`/replay?day=${tradingDate(t.date, t.time)}&trade=${t.id}&kind=live`} className="text-xs underline" style={muted}>See the chart</Link>
            </div>
            <div role="group" aria-label={`Setup for the ${t.time?.slice(0, 5) ?? ''} trade on ${day(t.date)}`} className="flex flex-wrap gap-2 mt-2">
              {SETUPS.map(s => {
                const on = picked[t.id] === s
                return (
                  <button key={s} type="button" aria-pressed={on} disabled={busy[t.id]} onClick={() => pick(t, s)}
                    className="px-3 py-1.5 rounded-lg text-sm disabled:opacity-50"
                    style={{ background: on ? 'var(--accent)' : 'var(--bg)', color: on ? '#000' : 'var(--text)', border: '1px solid var(--border)' }}>
                    {s}
                  </button>
                )
              })}
            </div>
            {failed?.id === t.id && <p role="alert" className="text-xs mt-2" style={{ color: 'var(--red)' }}>{failed.text}</p>}
          </li>
        ))}
      </ul>
      {left.length > FIRST && (
        <button type="button" onClick={() => setAll(a => !a)} className="text-xs underline mt-1" style={muted}>
          {all ? 'Show fewer' : `Show all ${trades.length}`}
        </button>
      )}
    </section>
  )
}
