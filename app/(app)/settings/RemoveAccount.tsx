'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { functionError } from '@/lib/functionError'

// The last step before someone's account and everything in it goes for good
// (supabase/functions/remove-account): typing its email. For "Delete my account" and for the
// owner removing someone.
export default function RemoveAccount({ person, email, label, onDone, onCancel }: {
  person: string
  email: string
  label: string
  onDone: () => void
  onCancel: () => void
}) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function remove(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    const { error } = await createClient().functions.invoke('remove-account', { body: { person } })
    if (!error) { onDone(); return }
    setError(`It didn’t finish: ${await functionError(error)}. Trying again carries on where it stopped.`)
    setBusy(false)
  }

  return (
    <form onSubmit={remove} className="mt-3">
      <label className="block text-xs" style={{ color: 'var(--text-muted)' }}>
        This can’t be undone. Type <span style={{ color: 'var(--text)' }}>{email}</span> to confirm.
        <input value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false}
          className="block w-full mt-1 px-3 py-2 text-sm rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
      </label>
      <div className="flex flex-wrap gap-2 mt-2">
        <button type="submit" disabled={busy || typed.trim().toLowerCase() !== email.toLowerCase()}
          className="text-xs px-3 py-1.5 rounded-lg disabled:opacity-40" style={{ background: 'var(--red-bg)', border: '1px solid var(--red)', color: 'var(--red)' }}>
          {busy ? 'Deleting…' : label}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className="text-xs px-3 py-1.5 rounded-lg disabled:opacity-50"
          style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>Cancel</button>
      </div>
      {error && <p role="alert" className="text-xs mt-2" style={{ color: 'var(--red)' }}>{error}</p>}
    </form>
  )
}
