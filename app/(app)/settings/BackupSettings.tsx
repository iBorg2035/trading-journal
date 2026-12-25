'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { DatabaseBackup } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { backupTime, type BackupStatus } from '@/lib/backups'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }

// The weekly backup (supabase/functions/weekly-backup): its switch, a button to get one
// now, and how the last one went.
export default function BackupSettings({ userId, email, status }: { userId: string; email: string; status: BackupStatus }) {
  const supabase = createClient()
  const router = useRouter()
  const [on, setOn] = useState(status.weekly)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function toggle(next: boolean) {
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.from('backup_prefs')
      .upsert({ user_id: userId, weekly: next, updated_at: new Date().toISOString() })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: `Couldn't save: ${error.message}` }); return }
    setOn(next)
  }

  async function sendNow() {
    setBusy(true)
    setMsg(null)
    const { data, error } = await supabase.functions.invoke('weekly-backup', { body: { now: true } })
    setBusy(false)
    if (error) {
      // The function answers errors as {"error": "..."}; show that rather than the generic status text.
      let text = error.message
      try {
        const body = await (error as { context?: Response }).context?.json()
        if (body?.error) text = body.error
      } catch { /* keep the generic message */ }
      setMsg({ ok: false, text: `Not sent: ${text}` })
    } else {
      setMsg({ ok: true, text: `Sent to ${data?.to ?? email}. It should arrive within a minute.` })
    }
    router.refresh() // "Last backup" below comes from the server
  }

  return (
    <div className="rounded-xl p-6 mt-6" style={cardStyle}>
      <h3 className="font-semibold mb-1 flex items-center gap-2">
        <DatabaseBackup size={16} style={{ color: 'var(--green)' }} /> Weekly backup
      </h3>
      <p className="text-xs mb-4" style={muted}>
        A file with everything you&apos;ve put in the journal: trades, journal days, notebook, plan, rules, goals and settings.
        If something ever gets lost, that file puts it back (the email says how). Screenshot pictures and market prices aren&apos;t in it.
      </p>
      {!status.ready ? (
        <p className="text-sm" style={muted}>The weekly backup needs its database update first.</p>
      ) : (
        <>
          <label className="flex items-start gap-3 text-sm cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={on} disabled={busy} onChange={e => toggle(e.target.checked)} />
            <span>
              Email me a backup every Sunday
              <span className="block text-xs" style={muted}>To {email}, in the afternoon.</span>
            </span>
          </label>
          <p className="text-xs mt-3" style={muted}>
            {status.sent
              ? `Last backup: ${backupTime(status.sent.at)}${status.sent.bytes ? `, ${Math.ceil(status.sent.bytes / 1024).toLocaleString('en-US')} KB` : ''}.`
              : 'No backup sent yet.'}
          </p>
          {status.failed && (
            <p className="text-xs mt-1" style={{ color: 'var(--red)' }}>
              The last try failed ({backupTime(status.failed.at)}): {status.failed.detail ?? 'no reason given'}
            </p>
          )}
          <button type="button" onClick={sendNow} disabled={busy}
            className="mt-4 text-xs px-3 py-1.5 rounded-lg disabled:opacity-50"
            style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
            {busy ? 'Working…' : 'Send one now'}
          </button>
          {msg && <p className="text-xs mt-2" style={{ color: msg.ok ? 'var(--green)' : 'var(--red)' }}>{msg.text}</p>}
        </>
      )}
    </div>
  )
}
