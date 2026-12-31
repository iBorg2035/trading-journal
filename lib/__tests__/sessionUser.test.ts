import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createServerClient } from '@supabase/ssr'
import { PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from 'next/constants'
import config from '../../next.config'
import { sessionUser } from '../supabase/sessionUser'

// Runs the real auth library path — session cookie → getClaims → signing key → WebCrypto
// signature check — against a fake Supabase: an ES256 key made here signs the tokens and
// the fake serves its public half at /auth/v1/.well-known/jwks.json. Every request the
// library makes is recorded, so the tests show which ones reach the network.

const USER_ID = '00000000-0000-4000-8000-000000000001'
const EMAIL = 'trader@example.com'
const KID = 'test-key'

const b64url = (data: string | ArrayBuffer) =>
  Buffer.from(typeof data === 'string' ? data : new Uint8Array(data)).toString('base64url')

let signingKey: CryptoKeyPair
let publicJwk: JsonWebKey

beforeAll(async () => {
  signingKey = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  publicJwk = { ...(await crypto.subtle.exportKey('jwk', signingKey.publicKey)), kid: KID, alg: 'ES256', use: 'sig' } as JsonWebKey
})

async function accessToken(privateKey = signingKey.privateKey) {
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: KID, typ: 'JWT' }))
  const body = b64url(JSON.stringify({
    sub: USER_ID, email: EMAIL, aud: 'authenticated', role: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
  }))
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(`${head}.${body}`))
  return `${head}.${body}.${b64url(sig)}`
}

// A fake project: each test uses its own ref, because the library shares fetched keys
// between clients of the same project for 10 minutes (that's the point).
function fakeProject(ref: string) {
  const calls: string[] = []
  const fetch = async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    calls.push(url.pathname)
    if (url.pathname === '/auth/v1/.well-known/jwks.json') return Response.json({ keys: [publicJwk] })
    if (url.pathname === '/auth/v1/user') return Response.json({ code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' }, { status: 403 })
    return Response.json({ msg: 'not found' }, { status: 404 })
  }
  // One server request: a fresh client reading that request's cookies, as lib/supabase/server does.
  const request = (token: string | null) => {
    const session = token && {
      access_token: token, refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: USER_ID, email: EMAIL, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
    }
    const cookies = session ? [{ name: `sb-${ref}-auth-token`, value: 'base64-' + b64url(JSON.stringify(session)) }] : []
    return createServerClient(`https://${ref}.supabase.co`, 'test-key-not-real', {
      global: { fetch },
      cookies: { getAll: () => cookies, setAll: () => {} },
    })
  }
  return { request, calls }
}

describe('sessionUser', () => {
  it('verifies a session locally: no Auth server call, and the key is fetched once for every request', async () => {
    const project = fakeProject('unit-valid')
    const token = await accessToken()
    for (let i = 0; i < 3; i++) {
      expect(await sessionUser(project.request(token))).toEqual({ id: USER_ID, email: EMAIL })
    }
    expect(project.calls).toEqual(['/auth/v1/.well-known/jwks.json'])
  })

  it('is signed out without any network call when there is no session', async () => {
    const project = fakeProject('unit-none')
    expect(await sessionUser(project.request(null))).toBeNull()
    expect(project.calls).toEqual([])
  })

  it('rejects a token signed with another key, falling back to the Auth server', async () => {
    const project = fakeProject('unit-forged')
    const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    expect(await sessionUser(project.request(await accessToken(other.privateKey)))).toBeNull()
    expect(project.calls).toContain('/auth/v1/user')
  })
})

// next.config.ts reads the keys while the site is built.
describe('signing keys built into the site', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })
  // A server running a site built while Supabase answered like this.
  const builtWhen = async (answer: () => Promise<Response>) => {
    vi.stubGlobal('fetch', answer)
    const { env } = await config(PHASE_PRODUCTION_BUILD)
    vi.unstubAllGlobals()
    vi.stubEnv('SUPABASE_SIGNING_KEYS', env!.SUPABASE_SIGNING_KEYS)
    vi.resetModules()
    return (await import('../supabase/sessionUser')).sessionUser
  }

  it('checks a session without asking the network anything', async () => {
    const project = fakeProject('built-in')
    const check = await builtWhen(async () => Response.json({ keys: [publicJwk] }))
    expect(await check(project.request(await accessToken()))).toEqual({ id: USER_ID, email: EMAIL })
    expect(project.calls).toEqual([])
  })

  it('still turns away a token signed with another key', async () => {
    const project = fakeProject('built-in-forged')
    const check = await builtWhen(async () => Response.json({ keys: [publicJwk] }))
    const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    expect(await check(project.request(await accessToken(other.privateKey)))).toBeNull()
  })

  it.each([
    ['a key was made after the build', async () => Response.json({ keys: [{ ...publicJwk, kid: 'older-key' }] })],
    ['the project has none', async () => Response.json({ keys: [] })],
    ['Supabase answered with something else', async () => new Response('<html>', { status: 502 })],
    ['Supabase didn’t answer', async () => { throw new Error('timeout') }],
  ])('fetches the key once, as before, when %s', async (_, answer) => {
    const project = fakeProject(`built-in-${_.length}`)
    const check = await builtWhen(answer)
    for (let i = 0; i < 2; i++) expect(await check(project.request(await accessToken()))).toEqual({ id: USER_ID, email: EMAIL })
    expect(project.calls).toEqual(['/auth/v1/.well-known/jwks.json'])
  })

  it('asks for them only while building', async () => {
    const asked = vi.fn()
    vi.stubGlobal('fetch', asked)
    expect((await config(PHASE_PRODUCTION_SERVER)).env).toEqual({ SUPABASE_SIGNING_KEYS: '[]' })
    expect(asked).not.toHaveBeenCalled()
  })
})
