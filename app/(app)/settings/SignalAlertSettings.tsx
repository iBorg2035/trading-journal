'use client'

import { useState } from 'react'
import { MoonStar } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { QUIET_RATIO, QUIET_STATS } from '@/supabase/functions/market-signals/signal'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }

// Market signal emails (supabase/functions/market-signals). Off until switched on here;
// the email carries a calendar invite, so the day also lands in your calendar app.
export default function SignalAlertSettings({ userId, email, initialOn, ready, today }: {
  userId: string
  email: string
  initialOn: boolean
  today: string // what today's check decided (lib/marketSignals signalStatus)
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
        <MoonStar size={16} style={{ color: '#a78bfa' }} /> Market signal alerts
      </h3>
      <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>
        <b>Quiet overnight:</b> each weekday at about 9:40 ET the journal checks whether the overnight range (18:00–9:29) was
        {' '}{QUIET_RATIO}× its 20-day average or less. On those days the session stayed under its average range
        {' '}{Math.round(QUIET_STATS.allPct)}% of the time ({Math.round(QUIET_STATS.recentPct)}% in the last 12 months).
        When it fires, a banner shows here until the close and the day is marked <i>Quiet</i> on the Calendar.
      </p>
      <p className="text-xs mb-4 rounded-lg px-3 py-2" style={{ background: 'rgba(167,139,250,0.10)', color: 'var(--text)' }}>{today}</p>
      {!ready ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Signal alerts need the market-signals database update first.</p>
      ) : (
        <>
          <label className="flex items-start gap-3 text-sm cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={on} disabled={busy} onChange={e => toggle(e.target.checked)} />
            <span>
              Email me when a signal fires
              <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                To {email}, with a calendar invite for the session so it shows in your calendar too.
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
