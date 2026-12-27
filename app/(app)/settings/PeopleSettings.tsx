'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Users } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import RemoveAccount from './RemoveAccount'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' })

export interface Invite { email: string; invited_at: string; joined_at: string | null; person_id: string | null }

// The guest list (the invites table): only these people can make an account, each with a
// private journal of their own. The database turns everyone else away.
export default function PeopleSettings({ people, open }: {
  people: Invite[]
  open: boolean | null // Supabase's own switch for new accounts (lib/signIn); null: couldn't tell
}) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null) // email of someone who joined
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function add(e: React.FormEvent) {
    e.preventDefault()
    const to = email.trim().toLowerCase()
    setBusy(true)
    setMsg(null)
    const { error } = await createClient().from('invites').insert({ email: to })
    setBusy(false)
    if (error) {
      setMsg({ ok: false, text: error.code === '23505' ? `${to} is already on the list.`
        : error.code === '23514' ? 'That doesn’t look like an email address.' : `Couldn’t add them: ${error.message}` })
      return
    }
    setEmail('')
    setMsg({ ok: true, text: `${to} can join now. They won’t hear from the journal, so send them the message yourself.` })
    router.refresh()
  }

  async function copy(to: string) {
    const text = `I’ve set up a trading journal for you. Go to ${location.origin}/login, choose “Continue with Google” and use ${to}.`
    try {
      await navigator.clipboard.writeText(text)
      setMsg({ ok: true, text: 'Message copied. Paste it wherever you talk to them.' })
    } catch {
      setMsg({ ok: true, text: `Copy this: ${text}` })
    }
  }

  // Someone who hasn't joined has nothing to delete. If they joined in the meantime, this finds
  // nobody and the refreshed list shows them as joined.
  async function takeOff(to: string) {
    setBusy(true)
    setMsg(null)
    const { error } = await createClient().from('invites').delete().eq('email', to).is('person_id', null)
    setBusy(false)
    if (error) setMsg({ ok: false, text: `Couldn’t remove them: ${error.message}` })
    router.refresh()
  }

  const small = 'text-xs px-3 py-1.5 rounded-lg disabled:opacity-50'
  const plain = { background: 'var(--bg)', border: '1px solid var(--border)' }
  return (
    <div className="rounded-xl p-6 mt-6" style={cardStyle}>
      <h3 className="font-semibold mb-1 flex items-center gap-2"><Users size={16} style={{ color: 'var(--blue)' }} /> People</h3>
      <p className="text-xs mb-4" style={muted}>
        Only people on this list can join. Each gets a private journal: they can’t see yours, your market data or your AI key.
        Your weekly backup doesn’t include theirs. Use the address of their Google account, since sign-in emails only reach
        people on your Supabase team.
      </p>
      {open === false && (
        <p className="text-xs mb-4" style={{ color: 'var(--yellow)' }}>
          Nobody can join yet: new accounts are switched off in Supabase. Turn on “Allow new users to sign up” under Authentication → Sign In / Providers.
        </p>
      )}
      <form onSubmit={add} className="flex flex-wrap items-end gap-2">
        <label className="flex-1 min-w-48 text-xs" style={muted}>
          Email
          <input type="email" autoComplete="off" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@gmail.com"
            className="block w-full mt-1 px-3 py-2 text-sm rounded-lg" style={{ ...plain, color: 'var(--text)' }} />
        </label>
        <button type="submit" disabled={busy || !email.trim()} className="text-sm px-4 py-2 rounded-lg disabled:opacity-50" style={plain}>Invite</button>
      </form>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className="text-xs mt-2 break-words" style={{ color: msg.ok ? 'var(--green)' : 'var(--red)' }}>{msg.text}</p>}
      {people.length === 0 ? (
        <p className="text-sm mt-4" style={muted}>Nobody yet.</p>
      ) : (
        <ul className="mt-4">
          {people.map(p => (
            <li key={p.email} className="py-3" style={{ borderTop: '1px solid var(--border)' }}>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-48">
                  <p className="text-sm break-all">{p.email}</p>
                  <p className="text-xs" style={muted}>{p.joined_at ? `Joined ${day(p.joined_at)}` : `Invited ${day(p.invited_at)}, not joined yet`}</p>
                </div>
                {!p.person_id && <button type="button" onClick={() => copy(p.email)} className={small} style={plain}>Copy message</button>}
                {removing !== p.email && (
                  <button type="button" disabled={busy} className={small} style={plain}
                    onClick={() => { setMsg(null); if (p.person_id) setRemoving(p.email); else takeOff(p.email) }}>
                    {p.person_id ? 'Remove…' : 'Remove'}
                  </button>
                )}
              </div>
              {removing === p.email && p.person_id && (
                <>
                  <p className="text-xs mt-3" style={muted}>This deletes their journal too: trades, notes, screenshots and settings.</p>
                  <RemoveAccount person={p.person_id} email={p.email} label="Delete their journal" onCancel={() => setRemoving(null)}
                    onDone={() => { setRemoving(null); setMsg({ ok: true, text: `${p.email} is gone, with everything they had here.` }); router.refresh() }} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
