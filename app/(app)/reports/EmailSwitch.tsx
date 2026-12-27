'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'

// Whether each new rules check (supabase/functions/rules-report) is emailed too.
export default function EmailSwitch({ userId, email, initial, problem }: { userId: string; email: string; initial: boolean; problem: string | null }) {
  const [on, setOn] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function toggle(next: boolean) {
    setBusy(true)
    setError(null)
    const { error } = await createClient().from('trading_plan').upsert({ user_id: userId, report_email: next }, { onConflict: 'user_id' })
    setBusy(false)
    if (error) setError(`Couldn’t save: ${error.message}`)
    else setOn(next)
  }

  return (
    <div className="mb-3 text-sm">
      <label className="flex items-start gap-3 cursor-pointer w-fit">
        <input type="checkbox" className="mt-0.5" checked={on} disabled={busy} onChange={e => toggle(e.target.checked)} />
        <span>
          Email me each new one
          <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>To {email}, on the 1st and the 16th. It also shows up here.</span>
        </span>
      </label>
      {(error ?? problem) && <p role="alert" className="text-xs mt-2" style={{ color: 'var(--red)' }}>{error ?? problem}</p>}
    </div>
  )
}
