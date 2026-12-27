'use client'

import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' })

// What to tell someone whose key wasn't saved (app/api/ai-key). `said` is a reason to show as it is.
function explain({ error, said }: { error?: string; said?: string }): string {
  switch (error) {
    case 'bad_key': return said ?? 'That doesn’t look like a Claude API key.'
    case 'invalid_key': return 'Claude doesn’t know that key. Copy it again, or make a new one.'
    case 'turned_down': return `Claude turned it down: ${said}`
    case 'rate_limited': return 'Claude is busy right now. Try again in a minute.'
    case 'unreachable': return 'Claude couldn’t be reached. Try again in a minute.'
    case 'not_signed_in': return 'You’ve been signed out. Sign in again, then retry.'
    default: return 'It wasn’t saved. Try again in a minute.'
  }
}

// Each person's own Claude key for the AI coach (lib/aiKey). The site checks it with Claude and
// seals it before it's stored; from then on this only knows its last 4 characters.
export default function AiKeySettings({ userId, saved: initial, ready, owner }: {
  userId: string
  saved: { last4: string; savedAt: string } | null
  ready: boolean // false: AI_KEY_SECRET isn't in Vercel, or the sign-ups migration hasn't run
  owner: boolean // the owner's coach works without one, on the key in Vercel
}) {
  const [saved, setSaved] = useState(initial)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch('/api/ai-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      })
      // Signed out: the app's proxy redirects API calls to /login (fetch follows it).
      const body = res.redirected ? { error: 'not_signed_in' } : await res.json().catch(() => ({}))
      if (res.ok && body.last4) {
        setSaved({ last4: body.last4, savedAt: body.savedAt })
        setKey('')
        setMsg({ ok: true, text: 'Claude accepted it. The coach uses this key now.' })
      } else setMsg({ ok: false, text: explain(body) })
    } catch {
      setMsg({ ok: false, text: 'Couldn’t reach the journal. Check your connection and try again.' })
    }
    setBusy(false)
  }

  async function remove() {
    setBusy(true)
    setMsg(null)
    const { error } = await createClient().from('ai_keys').delete().eq('person_id', userId)
    setBusy(false)
    if (error) { setMsg({ ok: false, text: `Couldn’t remove it: ${error.message}` }); return }
    setSaved(null)
    setMsg({ ok: true, text: 'Removed from the journal. To switch the key off for good, delete it on Claude’s developer site too.' })
  }

  return (
    <div id="ai-key" className="rounded-xl p-6 mt-6 scroll-mt-4" style={cardStyle}>
      <h3 className="font-semibold mb-1 flex items-center gap-2">
        <Sparkles size={16} style={{ color: 'var(--purple)' }} /> AI coach
      </h3>
      <p className="text-xs mb-4" style={muted}>
        {owner
          ? 'Your coach uses the Claude key in Vercel. Save one here and it uses that instead. People you invite bring their own.'
          : 'The coach under Analytics and Weekly Review is Claude, on your own Claude API key. Anthropic bills you for it: at most about 20 cents a question.'}
      </p>
      {saved && (
        <div className="flex flex-wrap items-center gap-3 mb-4 text-sm">
          <span>Your key ends in <span className="font-mono">{saved.last4}</span>, saved {day(saved.savedAt)}.</span>
          <button type="button" onClick={remove} disabled={busy} className="text-xs underline disabled:opacity-50" style={muted}>Remove</button>
        </div>
      )}
      {!ready ? (
        <p className="text-sm" style={muted}>
          {owner ? 'Saving keys needs AI_KEY_SECRET in Vercel first (SETUP.md, section 2).' : 'Saving keys isn’t switched on here yet. Ask the person who runs this journal.'}
        </p>
      ) : (
        <>
          <ul className="text-xs mb-4 space-y-1.5 list-disc pl-4" style={muted}>
            <li>
              Make a key on <a href="https://platform.claude.com/keys/api-keys" target="_blank" rel="noreferrer" className="underline" style={{ color: 'var(--text)' }}>Claude’s developer site</a>.
              {' '}Choose one workspace for it, not the whole organization.
            </li>
            <li>It needs API credit. Max, Ultra and Team plans include some each month, which you claim on claude.ai; otherwise you buy it on the developer site.</li>
            <li>
              It’s encrypted before it’s stored and never shown again.
              {!owner && ' The person who runs this journal could still open it, so give its workspace a spending limit.'}
            </li>
          </ul>
          <form onSubmit={save} className="flex flex-wrap items-end gap-2">
            <label className="flex-1 min-w-48 text-xs" style={muted}>
              {saved ? 'Replace it with another key' : 'Claude API key'}
              <input type="password" autoComplete="off" spellCheck={false} required value={key} onChange={e => setKey(e.target.value)} placeholder="sk-ant-…"
                className="block w-full mt-1 px-3 py-2 text-sm rounded-lg font-mono" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
            </label>
            <button type="submit" disabled={busy || !key.trim()} className="text-sm px-4 py-2 rounded-lg disabled:opacity-50"
              style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
              {busy ? 'Checking…' : 'Check and save'}
            </button>
          </form>
        </>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className="text-xs mt-2" style={{ color: msg.ok ? 'var(--green)' : 'var(--red)' }}>{msg.text}</p>}
    </div>
  )
}
