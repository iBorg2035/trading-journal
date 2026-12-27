// Signing in: what people read when it doesn't work, and finding the way back from Google or an
// email link whichever page they land on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { PROBLEMS, signInProblem, signUpsOpen } from '../signIn'

const state = vi.hoisted(() => ({ user: null as string | null, swap: null as { message: string; code?: string } | null, swapped: [] as string[] }))
vi.mock('@supabase/ssr', () => ({
  createServerClient: (_u: string, _k: string, { cookies }: { cookies: { setAll: (c: object[]) => void } }) => ({
    auth: {
      getClaims: async () => ({ data: state.user && { claims: { sub: state.user } }, error: null }),
      getUser: async () => ({ data: { user: null } }),
      exchangeCodeForSession: async (code: string) => {
        state.swapped.push(code)
        if (!state.swap) cookies.setAll([{ name: 'session', value: 'yes', options: {} }])
        return { error: state.swap }
      },
    },
  }),
}))

describe('what went wrong', () => {
  it.each([
    [{ error: 'server_error', code: 'unexpected_failure', message: 'Database error saving new user' }, 'not_invited'],
    [{ code: 'unexpected_failure', message: 'Database error saving new user' }, 'not_invited'],
    [{ error: 'access_denied', code: 'signup_disabled', message: 'Signups not allowed for this instance' }, 'closed'],
    [{ code: 'otp_disabled', message: 'Signups not allowed for otp' }, 'closed'],
    [{ code: 'email_address_not_authorized', message: 'Email address "x" cannot be used as it is not authorized' }, 'use_google'],
    [{ message: 'Email address "x" cannot be used as it is not authorized' }, 'use_google'],
    [{ code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' }, 'too_many'],
    [{ error: 'access_denied', code: 'otp_expired', message: 'Email link is invalid or has expired' }, 'link_used'],
    [{ message: 'PKCE code verifier not found in storage.' }, 'other_browser'],
    [{ code: 'validation_failed', message: 'Unsupported provider: provider is not enabled' }, 'google_off'],
    [{ code: 'validation_failed', message: 'Unable to validate email address: invalid format' }, 'bad_email'],
    [{ error: 'access_denied', code: null, message: 'The user denied the request' }, 'cancelled'],
    [{ error: 'server_error', code: 'unexpected_failure', message: 'Unable to exchange external code: 4/0' }, 'other'],
    [{}, 'other'],
  ] as const)('%o', (from, problem) => {
    expect(signInProblem(from)).toBe(problem)
    expect(PROBLEMS[problem]).toMatch(/\.$/)
  })
})

describe('Supabase’s switch for new accounts', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  it.each([[{ disable_signup: false }, 200, true], [{ disable_signup: true }, 200, false], [{}, 500, null], [null, 0, null]])('%o (%i) → %s', async (body, status, open) => {
    vi.stubGlobal('fetch', async () => { if (!status) throw new TypeError('no network'); return Response.json(body, { status }) })
    expect(await signUpsOpen()).toBe(open)
  })
})

describe('the way back', () => {
  const callback = async (query: string) => {
    const r = await (await import('@/app/auth/callback/route')).GET(new NextRequest(`https://journal.example/auth/callback${query}`))
    return [r.headers.get('location'), r.cookies.get('session')?.value]
  }
  const visit = async (path: string) => (await (await import('@/proxy')).proxy(new NextRequest(`https://journal.example${path}`))).headers.get('location')
  beforeEach(() => { Object.assign(state, { user: null, swap: null, swapped: [] }); vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it('signs people in with the code they bring back', async () => {
    expect(await callback('?code=abc')).toEqual(['https://journal.example/dashboard', 'yes'])
    expect(state.swapped).toEqual(['abc'])
  })
  it('sends them back to the sign-in page with a reason, never the words from the address', async () => {
    expect(await callback('?error=server_error&error_code=unexpected_failure&error_description=Database+error+saving+new+user')).toEqual(['https://journal.example/login?error=not_invited', undefined])
    expect(await callback('?error_description=Call+this+number')).toEqual(['https://journal.example/login?error=other', undefined])
    expect(await callback('')).toEqual(['https://journal.example/login', undefined])
    state.swap = { message: 'invalid flow state, no valid flow state found', code: 'flow_state_not_found' }
    expect(await callback('?code=old')).toEqual(['https://journal.example/login?error=other_browser', undefined])
  })
  it('finishes a sign-in that landed on the front page', async () => {
    expect(await visit('/?code=abc')).toBe('https://journal.example/auth/callback?code=abc')
    expect(await visit('/?error=server_error&error_description=Database+error+saving+new+user')).toBe('https://journal.example/auth/callback?error=server_error&error_description=Database+error+saving+new+user')
    expect(await visit('/login?code=abc')).toBe('https://journal.example/auth/callback?code=abc')
  })
  it('otherwise keeps signed-out people on the sign-in page and signed-in people off it', async () => {
    for (const p of ['/', '/dashboard', '/settings?code=abc', '/api/ai-key']) expect([p, await visit(p)]).toEqual([p, 'https://journal.example/login'])
    for (const p of ['/login', '/login?error=not_invited', '/auth/callback?code=abc']) expect([p, await visit(p)]).toEqual([p, null])
    state.user = 'someone'
    expect([await visit('/login'), await visit('/dashboard')]).toEqual(['https://journal.example/dashboard', null])
  })
  it('shows the privacy page to everyone, and nothing else that starts like it', async () => {
    for (const who of [null, 'someone']) { state.user = who; expect([who, await visit('/privacy')]).toEqual([who, null]) }
    state.user = null
    for (const p of ['/privacy/x', '/privacyx']) expect([p, await visit(p)]).toEqual([p, 'https://journal.example/login'])
  })
})
