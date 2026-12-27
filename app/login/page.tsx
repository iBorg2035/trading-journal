'use client'

import { useEffect, useState, Suspense } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { useSearchParams } from 'next/navigation'
import { PROBLEMS, signInProblem, type SignInProblem } from '@/lib/signIn'

function LoginForm() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [error, setError] = useState('')
  const searchParams = useSearchParams()
  const from = searchParams.get('error') // set by /auth/callback
  const callbackError = from && (PROBLEMS[from as SignInProblem] ?? PROBLEMS.other)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')
    const supabase = createClient()
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${location.origin}/auth/callback` },
    })
    if (error) {
      const problem = signInProblem(error)
      setError(problem === 'other' ? `Signing in didn’t work: ${error.message}` : PROBLEMS[problem])
    } else setSent(true)
    setLoading(false)
  }

  // Coming back from Google with the Back button can show this page as it was left.
  useEffect(() => {
    const shown = () => setGoogleLoading(false)
    window.addEventListener('pageshow', shown)
    return () => window.removeEventListener('pageshow', shown)
  }, [])

  // Asks which Google account every time: with several, only the invited one gets in.
  async function handleGoogle() {
    setGoogleLoading(true)
    setError('')
    const { error } = await createClient().auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${location.origin}/auth/callback`, queryParams: { prompt: 'select_account' } },
    })
    if (error) { setError(PROBLEMS[signInProblem(error)]); setGoogleLoading(false) }
  }

  if (sent) {
    return (
      <div className="rounded-xl p-8 text-center" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <div className="text-4xl mb-4">📬</div>
        <h2 className="font-semibold text-lg mb-2">Check your email</h2>
        <p style={{ color: 'var(--text-muted)' }} className="text-sm">
          We sent a sign-in link to <strong style={{ color: 'var(--text)' }}>{email}</strong>. Open it in this browser.
        </p>
      </div>
    )
  }

  return (
    <div className="rounded-xl p-8 space-y-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <div>
        <h1 className="font-semibold text-xl">Sign in</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>By invitation: use the email you were invited with.</p>
      </div>
      {searchParams.has('deleted') && <p role="status" className="text-sm" style={{ color: 'var(--green)' }}>Your account and everything in it are deleted.</p>}
      {(error || callbackError) && <p role="alert" className="text-sm" style={{ color: 'var(--red)' }}>{error || callbackError}</p>}

      <button type="button" onClick={handleGoogle} disabled={googleLoading}
        className="w-full py-2.5 rounded-lg text-sm font-semibold flex items-center justify-center gap-3 transition-opacity hover:opacity-90 disabled:opacity-50"
        style={{ background: '#fff', color: '#1f1f1f' }}>
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
        </svg>
        {googleLoading ? 'Opening Google…' : 'Continue with Google'}
      </button>

      <div className="flex items-center gap-3">
        <div className="flex-1 h-px" style={{ background: 'var(--border)' }} />
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>or</span>
        <div className="flex-1 h-px" style={{ background: 'var(--border)' }} />
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <label htmlFor="email" className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Email</label>
          <input id="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)}
            placeholder="you@example.com" className="w-full px-3 py-2 rounded-lg text-sm"
            style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
        </div>
        <button type="submit" disabled={loading}
          className="w-full py-2.5 rounded-lg text-sm font-semibold transition-opacity hover:opacity-80 disabled:opacity-50"
          style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }}>
          {loading ? 'Sending...' : 'Email me a sign-in link'}
        </button>
      </form>
    </div>
  )
}

export default function LoginPage() {
  return (
    <div className="min-h-screen flex items-center justify-center px-4" style={{ background: 'var(--bg)' }}>
      <div className="w-full max-w-sm">
        <div className="flex items-center gap-3 mb-8 justify-center">
          <div className="w-8 h-8 rounded-lg flex items-center justify-center text-sm font-bold" style={{ background: 'var(--accent)', color: '#000' }}>
            TJ
          </div>
          <span className="font-semibold text-lg">Trading Journal</span>
        </div>
        <Suspense fallback={<div className="rounded-xl p-8" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }} />}>
          <LoginForm />
        </Suspense>
        <p className="text-xs mt-4 px-2 text-center" style={{ color: 'var(--text-muted)' }}>
          Other people here can’t see your journal. The person who runs it looks after the database, so they could.{' '}
          <Link href="/privacy" className="underline">Privacy</Link>
        </p>
      </div>
    </div>
  )
}
