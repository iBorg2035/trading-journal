'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Sparkles } from 'lucide-react'

type Note = { text: string; error: boolean; settings?: string } // settings: the link to the key card, in words
type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; text: string }
  | ({ kind: 'note' } & Note)

const muted = { color: 'var(--text-muted)' }

// What to tell the user for each non-answer from /api/coach.
function explain(status: number, body: { error?: string; reason?: string; status?: number | null; said?: string; own?: boolean }): Note {
  if (body.reason === 'not_enough_trades') return { text: 'Not enough trades in this range for the coach — it needs at least 3.', error: false }
  if (body.reason === 'refused') return { text: 'The coach declined this one. The insights above still apply.', error: false }
  switch (body.error) {
    case 'not_signed_in': return { text: "You've been signed out — sign in again, then retry.", error: true }
    case 'not_configured': return { text: 'The AI coach isn’t set up yet: add ANTHROPIC_API_KEY to your Vercel environment variables (and .env.local for local use), then redeploy.', error: true }
    // own: it's the key saved in Settings, not the one in Vercel (lib/aiKey coachKey).
    case 'no_key': return { text: 'The AI coach runs on your own Claude key.', error: false, settings: 'Add one in Settings' }
    case 'key_unreadable': return { text: 'Your saved Claude key can’t be opened any more.', error: true, settings: 'Add it again in Settings' }
    case 'invalid_key': return body.own
      ? { text: 'Claude no longer accepts your key: it may have expired or been deleted.', error: true, settings: 'Replace it in Settings' }
      : { text: 'Your ANTHROPIC_API_KEY was rejected — check it in your Vercel environment variables.', error: true }
    case 'turned_down': return { text: `Claude turned this down: ${body.said}`, error: true }
    case 'unreachable': return { text: 'Claude couldn’t be reached — try again in a minute.', error: true }
    case 'rate_limited': return { text: 'Claude is busy right now — try again in a minute.', error: true }
    case 'api_error': return { text: `Claude returned an error${body.status ? ` (${body.status})` : ''} — try again.`, error: true }
    case 'bad_range': return { text: 'This range can’t be sent to the coach.', error: true }
    default: return { text: `Something went wrong${status ? ` (${status})` : ''} — try again.`, error: true }
  }
}

// "Ask AI coach": Claude's take on the range's aggregated stats (app/api/coach). The
// rule-based insights above it stay the source of truth; this puts them in words.
// Mount with a key per range so a new range starts fresh.
export default function AiCoach({ from, to }: { from: string; to: string }) {
  const [state, setState] = useState<State>({ kind: 'idle' })

  async function ask() {
    setState({ kind: 'loading' })
    try {
      const res = await fetch('/api/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to }),
      })
      // Signed out: the app's proxy redirects API calls to /login (fetch follows it).
      if (res.redirected) { setState({ kind: 'note', ...explain(401, { error: 'not_signed_in' }) }); return }
      const body = await res.json().catch(() => ({}))
      if (res.ok && typeof body.text === 'string' && body.text) setState({ kind: 'done', text: body.text })
      else setState({ kind: 'note', ...explain(res.status, body) })
    } catch {
      setState({ kind: 'note', text: 'Couldn’t reach the coach — check your connection and try again.', error: true })
    }
  }

  const btn = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }
  return (
    <div className="mt-5 pt-4 space-y-2" style={{ borderTop: '1px solid var(--border)' }}>
      {state.kind === 'done' ? (
        <>
          <p className="flex items-center gap-1.5 text-xs uppercase tracking-wider" style={{ color: 'var(--purple)' }}>
            <Sparkles size={12} /> AI coach
          </p>
          <p className="text-sm whitespace-pre-wrap">{state.text}</p>
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs" style={muted}>AI-written by Claude from these stats — check it against the numbers above.</p>
            <button type="button" onClick={ask} className="text-xs underline" style={muted}>Ask again</button>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={ask} disabled={state.kind === 'loading'}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm disabled:opacity-60" style={btn}>
              <Sparkles size={14} style={{ color: 'var(--purple)' }} />
              {state.kind === 'loading' ? 'Thinking…' : 'Ask AI coach'}
            </button>
            <span className="text-xs" style={muted}>Sends this range’s totals to Claude — no account names, notes or single trades.</span>
          </div>
          {state.kind === 'note' && (
            <p className="text-xs" role={state.error ? 'alert' : undefined} style={{ color: state.error ? 'var(--red)' : 'var(--text-muted)' }}>
              {state.text}
              {state.settings && <> <Link href="/settings#ai-key" className="underline" style={{ color: 'var(--text)' }}>{state.settings}</Link></>}
            </p>
          )}
        </>
      )}
    </div>
  )
}
