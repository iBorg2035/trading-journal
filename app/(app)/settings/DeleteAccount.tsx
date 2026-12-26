'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import RemoveAccount from './RemoveAccount'

// Everyone but the owner can take themselves and everything they've put in out of the journal.
export default function DeleteAccount({ userId, email }: { userId: string; email: string }) {
  const router = useRouter()
  const [asking, setAsking] = useState(false)

  async function leave() {
    await createClient().auth.signOut({ scope: 'local' })
    router.push('/login?deleted=1')
    router.refresh()
  }

  return (
    <div className="rounded-xl p-6 mt-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <h3 className="font-semibold mb-1">Delete my account</h3>
      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
        Deletes everything you’ve put in here: trades, journal, screenshots, plan, goals, settings and your Claude key.
        To keep a copy of your trades and journal, use Export at the top of the page first. Coming back takes a new invitation.
      </p>
      {asking
        ? <RemoveAccount person={userId} email={email} label="Delete my account" onDone={leave} onCancel={() => setAsking(false)} />
        : (
          <button type="button" onClick={() => setAsking(true)} className="mt-4 text-xs px-3 py-1.5 rounded-lg"
            style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--red)' }}>
            Delete my account…
          </button>
        )}
    </div>
  )
}
