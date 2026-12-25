'use client'

import { useState } from 'react'
import { Radio } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { SetupStatus } from '@/lib/marketSignals'
import { setupLabel } from '@/supabase/functions/market-signals/setups'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }

// Market signal alerts (supabase/functions/market-signals): today's state of each setup,
// and the email switch. Emails are off until switched on here; each carries a calendar
// invite, so the alert also lands in your calendar app.
export default function SignalAlertSettings({ userId, email, initialOn, ready, summary, statuses }: {
  userId: string
  email: string
  initialOn: boolean
  summary: string // the morning check in one line (lib/marketSignals signalsSummary)
  statuses: SetupStatus[] // each setup today (setupStatuses)
  ready: boolean // false until the market_signals migration has run
}) {
  const supabase = createClient()
  const [on, setOn] = useState(initialOn)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function toggle(next: boolean) {
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.from('signal_alert_prefs')
      .upsert({ user_id: userId, email: next, updated_at: new Date().toISOString() })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: `Couldn't save: ${error.message}` }); return }
    setOn(next)
  }

  async function sendTest() {
    setBusy(true)
    setMsg(null)
    const { data, error } = await supabase.functions.invoke('market-signals', { body: { test: true } })
    setBusy(false)
    if (error) {
      // The function answers errors as {"error": "..."}; show that rather than the generic status text.
      let text = error.message
      try {
        const body = await (error as { context?: Response }).context?.json()
        if (body?.error) text = body.error
      } catch { /* keep the generic message */ }
      setMsg({ ok: false, text: `Test not sent: ${text}` })
      return
    }
    setMsg({ ok: true, text: `Test sent to ${data?.to ?? email}. It should arrive within a minute, with a calendar invite attached.` })
  }

  return (
    <div className="rounded-xl p-6 mt-6" style={cardStyle}>
      <h3 className="font-semibold mb-1 flex items-center gap-2">
        <Radio size={16} style={{ color: '#a78bfa' }} /> Market signal alerts
      </h3>
      <p className="text-xs mb-3" style={{ color: 'var(--text-muted)' }}>
        The journal watches for the stat hunt&apos;s hits that can be known by 11:00 ET, plus your picks (see Stats → Findings). When one fires,
        a banner shows until the close and the day gets a badge on the Calendar.
      </p>
      <p className="text-xs mb-2 rounded-lg px-3 py-2" style={{ background: 'rgba(167,139,250,0.10)', color: 'var(--text)' }}>{summary}</p>
      <ul className="text-xs mb-4 space-y-1.5">
        {statuses.map(s => (
          <li key={s.id} className="flex gap-2">
            <span className="shrink-0 w-14 font-semibold" style={{ color: s.state === 'fired' ? '#a78bfa' : 'var(--text-muted)' }}>
              {s.state === 'fired' ? 'Fired' : s.state === 'not' ? 'Not today' : s.state === 'waiting' ? 'Waiting' : '—'}
            </span>
            <span><b>{setupLabel(s.meta)}. {s.meta.title}.</b> <span style={{ color: 'var(--text-muted)' }}>{s.text}</span></span>
          </li>
        ))}
      </ul>
      {!ready ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Signal alerts need the market-signals database update first.</p>
      ) : (
        <>
          <label className="flex items-start gap-3 text-sm cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={on} disabled={busy} onChange={e => toggle(e.target.checked)} />
            <span>
              Email me signals and the day&apos;s trade levels
              <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                To {email}: one email per check, listing every signal that fired since the last one, plus a
                calendar event for the day that each email updates. The trade plan&apos;s levels come at about
                9:45 ET, in the same email as any signals, on days the plan is on.
              </span>
            </span>
          </label>
          <button type="button" onClick={sendTest} disabled={busy}
            className="mt-4 text-xs px-3 py-1.5 rounded-lg disabled:opacity-50"
            style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
            {busy ? 'Working…' : 'Send a test email'}
          </button>
          {msg && <p className="text-xs mt-2" style={{ color: msg.ok ? 'var(--green)' : 'var(--red)' }}>{msg.text}</p>}
        </>
      )}
    </div>
  )
}
