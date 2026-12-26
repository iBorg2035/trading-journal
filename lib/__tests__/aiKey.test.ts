// Each person's own Claude key: sealed before it's saved, never shown again, and the only thing
// that pays for their questions. The owner's key in Vercel is for the owner alone.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomBytes } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { createClient } from '@supabase/supabase-js'
import { api, emptyProject, files, signIn } from './project'
import { keyProblem, seal, sealingKey, unseal } from '../aiKey'

const state = vi.hoisted(() => ({ who: null as string | null, db: null as unknown }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/supabase/sessionUser', () => ({ sessionUser: async () => (state.who ? { id: state.who, email: null } : null) }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => createClient('http://test.local', 'key', { global: { fetch: api(state.db as PGlite, state.who) }, auth: { persistSession: false } }),
}))

const madeUp = (n: string) => `sk-ant-api03-${n.repeat(40)}`
const OWNERS = madeUp('v'), SECRET = randomBytes(32).toString('base64')

describe('sealing', () => {
  const key = sealingKey(SECRET)!
  it('opens again for the same person with the same secret, and for nobody else', () => {
    const sealed = seal(OWNERS, 'person-1', key)
    expect(sealed).not.toContain('sk-ant')
    expect(unseal(sealed, 'person-1', key)).toBe(OWNERS)
    expect(seal(OWNERS, 'person-1', key)).not.toBe(sealed) // never the same text twice
    expect(unseal(sealed, 'person-2', key)).toBeNull()
    expect(unseal(sealed, 'person-1', randomBytes(32))).toBeNull()
    expect(unseal(sealed.slice(0, -2) + (sealed.endsWith('AA') ? 'BB' : 'AA'), 'person-1', key)).toBeNull()
    for (const junk of ['', 'v1.', 'v1.abc', 'v2.' + sealed.slice(3), OWNERS]) expect(unseal(junk, 'person-1', key)).toBeNull()
  })
  it('needs a real secret', () => {
    for (const s of [undefined, '', 'hunter2', randomBytes(16).toString('base64')]) expect(sealingKey(s ?? '')).toBeNull()
    expect(sealingKey(` ${SECRET}\n`)).toHaveLength(32)
  })
})

describe('what someone pastes', () => {
  it.each([[OWNERS, null], ['sk-ant-admin01-abcdefghijklmnopqrstuvwx', /Admin key/], ['sk-ant-oat01-abcdefghijklmnopqrstuvwx', /sign-in token/],
    ['sk-proj-abcdefghijklmnop', /another company/], ['sk-abcdefghijklmnopqrstuvwx', /another company/], ['AIzaSyabcdefghijk', /another company/],
    ['', /doesn’t look like/], ['sk-ant-short', /doesn’t look like/], [`${OWNERS} x`, /doesn’t look like/]])('%s', (key, says) => {
    if (says) expect(keyProblem(key)).toMatch(says)
    else expect(keyProblem(key)).toBeNull()
  })
})

describe('saving a key, and who pays for a question', { timeout: 30_000 }, () => {
  let db: PGlite, owner: string, guest: string
  const calls: { url: string; key: string | null }[] = []
  let claude: (url: string) => Response
  const answer = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
  const refuse = (status: number, type: string, message: string, details?: object) => () => answer({ type: 'error', error: { type, message, details } }, status)

  const save = async (key: unknown) => {
    const { POST } = await import('@/app/api/ai-key/route')
    const r = await POST(new Request('http://test.local/api/ai-key', { method: 'POST', body: JSON.stringify({ key }) }))
    return { status: r.status, body: await r.json() as Record<string, unknown> }
  }
  const askCoach = async () => {
    const { POST } = await import('@/app/api/coach/route')
    const r = await POST(new Request('http://test.local/api/coach', { method: 'POST', body: JSON.stringify({ from: '2026-10-19', to: '2026-10-23' }) }) as Parameters<typeof POST>[0])
    return { status: r.status, body: await r.json() as Record<string, unknown> }
  }

  beforeAll(async () => {
    db = await emptyProject()
    await db.exec(files.map(f => f.sql).join('\n'))
    ;[owner, guest] = [await signIn(db), await signIn(db)]
    state.db = db
    for (const who of [owner, guest]) {
      await db.exec(`insert into trades (user_id, symbol, asset_type, side, date, time, entry_price, net_pnl) select '${who}', 'MNQ', 'futures', 'long', '2026-10-20', time '10:00' + i * interval '9 minutes', 25000, 20 * i - 50 from generate_series(1, 5) i`)
    }
  }, 60_000)
  afterAll(() => db?.close())
  beforeEach(async () => {
    await db.exec('delete from ai_keys')
    calls.length = 0
    claude = url => (url.includes('/v1/models/')
      ? answer({ type: 'model', id: 'claude-opus-5-5', display_name: 'x', created_at: '2026-01-01T00:00:00Z' })
      : answer({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: 'Take fewer trades.' }] }))
    vi.stubEnv('AI_KEY_SECRET', SECRET)
    vi.stubEnv('ANTHROPIC_API_KEY', OWNERS)
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init)
      calls.push({ url: req.url, key: req.headers.get('authorization')?.replace('Bearer ', '') ?? req.headers.get('x-api-key') })
      return claude(req.url)
    })
  })
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

  it('asks Claude about the key first, then keeps it sealed', async () => {
    state.who = guest
    const mine = madeUp('g')
    const { status, body } = await save(`  ${mine}\n`)
    expect([status, body]).toEqual([200, { last4: 'gggg', savedAt: expect.any(String) }])
    expect(calls).toEqual([{ url: 'https://api.anthropic.com/v1/models/claude-opus-5-5', key: mine }])
    const rows = (await db.query<{ person_id: string; sealed: string; last4: string }>('select * from ai_keys')).rows
    expect(rows).toMatchObject([{ person_id: guest, last4: 'gggg' }])
    expect(JSON.stringify(rows)).not.toContain('sk-ant')
    // A second one takes its place.
    await save(madeUp('h'))
    expect((await db.query('select last4 from ai_keys')).rows).toEqual([{ last4: 'hhhh' }])
  })

  it('keeps nothing when the key is no good, and says why', async () => {
    state.who = guest
    expect(await save('hello')).toMatchObject({ status: 400, body: { error: 'bad_key', said: expect.stringMatching(/sk-ant-/) } })
    expect(await save(undefined)).toMatchObject({ status: 400, body: { error: 'bad_key' } })
    expect(calls).toEqual([])
    claude = refuse(401, 'authentication_error', 'invalid api key')
    expect(await save(madeUp('g'))).toMatchObject({ status: 400, body: { error: 'invalid_key' } })
    claude = refuse(400, 'invalid_request_error', 'This API key is not scoped to a workspace')
    expect(await save(madeUp('g'))).toMatchObject({ status: 400, body: { error: 'turned_down', said: 'This API key is not scoped to a workspace' } })
    vi.stubEnv('AI_KEY_SECRET', '')
    expect(await save(madeUp('g'))).toMatchObject({ status: 503, body: { error: 'not_ready' } })
    state.who = null
    expect((await save(madeUp('g'))).status).toBe(401)
    expect((await db.query('select 1 from ai_keys')).rows).toEqual([])
  })

  it('never uses the owner’s key for anyone else', async () => {
    state.who = guest
    expect(await askCoach()).toMatchObject({ status: 409, body: { error: 'no_key' } })
    expect(calls).toEqual([])

    await save(madeUp('g'))
    calls.length = 0
    expect(await askCoach()).toEqual({ status: 200, body: { text: 'Take fewer trades.' } })
    expect(calls.map(c => c.key)).toEqual([madeUp('g')])

    // A key that can't be opened any more isn't a reason to use the owner's either.
    vi.stubEnv('AI_KEY_SECRET', randomBytes(32).toString('base64'))
    calls.length = 0
    expect(await askCoach()).toMatchObject({ status: 409, body: { error: 'key_unreadable' } })
    expect(calls).toEqual([])
  })

  it('uses the key in Vercel for the owner, until they save one of their own', async () => {
    state.who = owner
    expect((await askCoach()).body).toEqual({ text: 'Take fewer trades.' })
    await save(madeUp('o'))
    await askCoach()
    expect(calls.filter(c => c.url.includes('/v1/messages')).map(c => c.key)).toEqual([OWNERS, madeUp('o')])

    await db.exec('delete from ai_keys')
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    expect(await askCoach()).toMatchObject({ status: 503, body: { error: 'not_configured' } })
  })

  it.each([
    ['a key that stopped working', refuse(401, 'authentication_error', 'expired'), { error: 'invalid_key' }],
    ['no credit', refuse(402, 'billing_error', 'Your credit balance is too low'), { error: 'turned_down', said: 'Your credit balance is too low' }],
    ['no credit, said the other way', refuse(400, 'invalid_request_error', 'Your credit balance is too low'), { error: 'turned_down', said: 'Your credit balance is too low' }],
    ['a spending limit', refuse(429, 'rate_limit_error', 'You have reached your API usage limits', { error_code: 'enforced_spend_limit_reached' }), { error: 'turned_down', said: 'You have reached your API usage limits' }],
    ['too many at once', refuse(429, 'rate_limit_error', 'slow down'), { error: 'rate_limited' }],
    ['a bad moment at Claude', refuse(529, 'overloaded_error', 'overloaded'), { error: 'api_error', status: 529 }],
  ])('passes on what went wrong: %s', async (_, reply, body) => {
    state.who = guest
    await save(madeUp('g'))
    claude = reply
    const r = await askCoach()
    expect(r.status).toBeGreaterThanOrEqual(400)
    expect(r.body).toEqual({ own: true, ...body })
  })
})
