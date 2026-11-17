'use client'

import { useState, Suspense } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useSearchParams } from 'next/navigation'

function LoginForm() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const searchParams = useSearchParams()
  const callbackError = searchParams.get('error')

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')
    const supabase = createClient()
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${location.origin}/auth/callback` },
    })
    if (error) setError(error.message)
    else setSent(true)
    setLoading(false)
  }

  if (sent) {
    return (
      <div className="rounded-xl p-8 text-center" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <div className="text-4xl mb-4">📬</div>
        <h2 className="font-semibold text-lg mb-2">Check your email</h2>
        <p style={{ color: 'var(--text-muted)' }} className="text-sm">
          We sent a magic link to <strong style={{ color: 'var(--text)' }}>{email}</strong>
        </p>
      </div>
    )
  }

  return (
    <div className="rounded-xl p-8 space-y-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <h1 className="font-semibold text-xl">Sign in</h1>

      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Enter your email to receive a magic link.</p>
        <div className="space-y-2">
          <label className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Email</label>
          <input type="email" required value={email} onChange={e => setEmail(e.target.value)}
            placeholder="you@example.com" className="w-full px-3 py-2 rounded-lg text-sm"
            style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
        </div>
        {(error || callbackError) && <p className="text-sm" style={{ color: 'var(--red)' }}>{error || callbackError}</p>}
        <button type="submit" disabled={loading}
          className="w-full py-2.5 rounded-lg text-sm font-semibold transition-opacity disabled:opacity-50"
          style={{ background: 'var(--green)', color: '#000' }}>
          {loading ? 'Sending...' : 'Send magic link'}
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
          <div className="w-8 h-8 rounded-lg flex items-center justify-center text-sm font-bold" style={{ background: 'var(--green)', color: '#000' }}>
            TJ
          </div>
          <span className="font-semibold text-lg">Trading Journal</span>
        </div>
        <Suspense fallback={<div className="rounded-xl p-8" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }} />}>
          <LoginForm />
        </Suspense>
      </div>
    </div>
  )
}
