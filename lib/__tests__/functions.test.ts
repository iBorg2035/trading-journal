// The online functions that anyone with the site's address could call: deleting an account, and
// the two that send email. This runs them as they are (supabase/functions), against the setup
// files in a test database and stand-ins for Supabase and the mail service.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createClient } from '@supabase/supabase-js'
import { functionError } from '../functionError'
import { cloud, emptyProject, files, SECRET, signIn } from './project'

const ENV: Record<string, string> = {
  SUPABASE_URL: 'http://test.local', SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET }), APP_URL: 'https://journal.example',
  AGENTMAIL_API_KEY: 'am_made_up', AGENTMAIL_INBOX: 'sender@example.com',
}

describe('online functions', { timeout: 30_000 }, () => {
  let db: PGlite, owner: string, guest: string, friend: string
  let mails: { to: string[]; subject: string }[] = []
  let broken = '' // a Supabase address that fails for now

  // Starts a function, ready to be asked something.
  const start = async (name: string) => {
    let handler!: (req: Request) => Promise<Response>
    vi.stubGlobal('Deno', { env: { get: (k: string) => ENV[k] }, serve: (h: typeof handler) => { handler = h } })
    vi.resetModules()
    const path = new URL(`../../supabase/functions/${name}/index.ts`, import.meta.url).pathname
    await import(/* @vite-ignore */ path)
    return handler
  }
  // Runs a function as `who` (null: with only the site's public key, as anyone could).
  const call = async (name: string, who: string | null, body: unknown, headers: Record<string, string> = {}) => {
    const r = await (await start(name))(new Request(`http://test.local/functions/v1/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${who ?? 'sb_publishable_made_up'}`, ...headers }, body: JSON.stringify(body) }))
    return { status: r.status, body: await r.json() as Record<string, unknown>, headers: r.headers }
  }
  const n = async (table: string, where: string) => (await db.query<{ n: number }>(`select count(*)::int n from ${table} where ${where}`)).rows[0].n
  const belongings = async (who: string) => [await n('auth.users', `id = '${who}'`), await n('trades', `user_id = '${who}'`), await n('journal_entries', `user_id = '${who}'`), await n('storage.objects', `name like '${who}/%'`)]
  // A journal with trades, a day, and pictures in two folders: more than the Storage API lists at once.
  const fill = (who: string, pictures: number) => db.exec(`
    insert into trades (user_id, symbol, asset_type, side, date, entry_price) select '${who}', 'MNQ', 'futures', 'long', '2030-01-07', 1 from generate_series(1, 3);
    insert into journal_entries (user_id, date) values ('${who}', '2030-01-07');
    insert into storage.objects (bucket_id, name, metadata) select 'journal-screenshots', '${who}/2030-01-0' || 7 + (i % 10 > 8)::int || '/' || lpad(i::text, 5, '0') || '.png', '{"size": 10}' from generate_series(1, ${pictures}) i`)

  beforeAll(async () => {
    db = await emptyProject()
    await db.exec(files.map(f => f.sql).join('\n'))
    ;[owner, guest, friend] = [await signIn(db, 'owner@example.com'), await signIn(db, 'guest@example.com'), await signIn(db, 'friend@example.com')]
    await fill(owner, 5); await fill(guest, 2300); await fill(friend, 5)
  }, 60_000)
  afterAll(() => db?.close())
  beforeEach(() => {
    mails = []
    broken = ''
    const supabase = cloud(db)
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init)
      if (req.url.startsWith('https://api.agentmail.to/')) { mails.push(await req.json()); return new Response('{}') }
      if (!req.url.startsWith('http://test.local/')) throw new Error(`unexpected call to ${req.url}`)
      return broken && `${req.method} ${req.url}`.includes(broken) ? new Response('{"message":"not now"}', { status: 400 }) : supabase(req)
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  describe('remove-account', () => {
    it('only listens to the person themselves and the owner, and never deletes the owner', async () => {
      const before = [await belongings(owner), await belongings(guest), await belongings(friend)]
      for (const [who, person, status] of [
        [null, guest, 401], ['11111111-1111-4111-8111-111111111111', guest, 401], // nobody, and somebody who's gone
        [guest, friend, 403], [guest, owner, 403], [owner, owner, 403],
        [guest, undefined, 400], [owner, `${guest}/..`, 400], [owner, '', 400],
      ] as const) expect([who, person, (await call('remove-account', who, { person })).status]).toEqual([who, person, status])
      expect([await belongings(owner), await belongings(guest), await belongings(friend)]).toEqual(before)
    })

    it('deletes someone’s pictures, journal, sign-in and invite when they ask, and carries on after a hiccup', async () => {
      broken = 'DELETE http://test.local/storage/'
      expect(await call('remove-account', guest, { person: guest })).toMatchObject({ status: 502, body: { error: expect.stringMatching(/pictures couldn't be deleted/) } })
      expect(await belongings(guest)).toEqual([1, 3, 1, 2300])
      broken = '/rpc/clear_person'
      expect((await call('remove-account', guest, { person: guest })).status).toBe(502)
      expect(await belongings(guest)).toEqual([1, 3, 1, 0])
      broken = ''
      expect(await call('remove-account', guest, { person: guest })).toMatchObject({ status: 200, body: { status: 'deleted' } })
      expect(await belongings(guest)).toEqual([0, 0, 0, 0])
      expect(await n('invites', `email = 'guest@example.com'`)).toBe(0)
      expect([await belongings(owner), await belongings(friend)]).toEqual([[1, 3, 1, 5], [1, 3, 1, 5]])
    })

    it('lets the owner remove someone', async () => {
      const third = await signIn(db, 'third@example.com')
      await fill(third, 2)
      expect((await call('remove-account', owner, { person: third })).status).toBe(200)
      expect(await belongings(third)).toEqual([0, 0, 0, 0])
      expect(await belongings(owner)).toEqual([1, 3, 1, 5])
    })

    it('can only be used from the journal’s own page', async () => {
      const from = async (origin: string) => (await call('remove-account', null, {}, { Origin: origin })).headers.get('access-control-allow-origin')
      expect([await from('https://journal.example'), await from('https://evil.example')]).toEqual(['https://journal.example', null])
    })
  })

  it('gets a function’s own words to the page', async () => {
    const ask = async (answer: () => Response) => {
      const site = createClient('http://test.local', 'made-up', { global: { fetch: async () => answer() } })
      return functionError((await site.functions.invoke('remove-account', { body: {} })).error)
    }
    expect(await ask(() => Response.json({ error: 'only the owner can remove someone else' }, { status: 403 }))).toBe('only the owner can remove someone else')
    expect(await ask(() => new Response('<html>', { status: 500 }))).toMatch(/non-2xx/)
    expect(await ask(() => { throw new TypeError('no network') })).toMatch(/Failed to send/)
  })

  it('sends a backup now to the owner only', async () => {
    expect((await call('weekly-backup', null, { now: true })).status).toBe(401)
    expect((await call('weekly-backup', friend, { now: true })).status).toBe(403)
    expect([mails, await n('backup_runs', 'true')]).toEqual([[], 0])
    expect(await call('weekly-backup', owner, { now: true })).toMatchObject({ status: 200, body: { to: 'owner@example.com' } })
    expect(mails.map(m => m.to)).toEqual([['owner@example.com']])
  })

  describe('rules-report', () => {
    const at = (iso: string) => vi.setSystemTime(new Date(iso))
    const saved = async () => (await db.query<{ slug: string; summary: string; mail: string }>(`select slug, summary,
      case when emailed_at is not null then 'sent' when email_error is not null then 'failed' else '' end mail from reports where topic = 'Rules check' order by position`)).rows
    const trade = (date: string, time: string, net: number) => db.exec(`insert into trades (user_id, symbol, asset_type, side, date, time, entry_price, net_pnl)
      values ('${owner}', 'MNQ', 'futures', 'long', '${date}', '${time}', 1, ${net})`)
    beforeAll(async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await db.exec(`update trades set net_pnl = 50, time = '06:00' where user_id = '${owner}'`) // January 7, 2030
      await trade('2030-01-15', '18:30', -400) // that evening is the 16th's trading day
      await trade('2030-01-22', '09:30', 100)
      await db.exec(`insert into trading_plan (user_id, plan_text, max_loss_per_trade, entry_start, entry_end, skip_start, skip_end, report_email, report_from)
        values ('${owner}', '', 185, '05:00', '11:00', '09:00', '10:00', true, '2030-01-16')`)
    })
    afterAll(() => { vi.useRealTimers() })

    it('writes every finished half month, and emails only the newest, once', async () => {
      at('2030-02-01T21:30:00Z') // 4:30 PM in New York: too early for the email
      expect((await call('rules-report', null, {})).body).toEqual({ status: 'done', written: 2, updated: 0, email: 'not now' })
      expect(await saved()).toEqual([
        { slug: 'rules-2030-01-16', summary: 'You followed every rule on 0 of 2 trades. Fix this first: only open trades inside your hours.', mail: '' },
        { slug: 'rules-2030-01-01', summary: 'You followed every rule on 3 of 3 trades. Nothing to fix.', mail: '' }])
      at('2030-02-01T22:00:00Z')
      const ask = await start('rules-report')
      const twice = await Promise.all([1, 2].map(async () => (await ask(new Request('http://test.local/', { method: 'POST' }))).json()))
      expect(twice.map(r => r.email).sort()).toEqual(['just tried', 'sent'])
      at('2030-02-01T23:00:00Z')
      expect((await call('rules-report', null, {})).body).toEqual({ status: 'done', written: 0, updated: 0, email: 'already sent' })
      expect(mails.map(m => [m.to, m.subject])).toEqual([[['owner@example.com'], 'Rules check, January 16–31, 2030']])
    })

    it('adds trades logged late, for five days', async () => {
      await trade('2030-01-31', '07:00', 60)
      at('2030-02-03T22:00:00Z')
      expect((await call('rules-report', null, {})).body).toEqual({ status: 'done', written: 0, updated: 1, email: 'already sent' })
      expect((await saved())[0]).toMatchObject({ summary: expect.stringMatching(/on 1 of 3 trades/), mail: 'sent' })
      await trade('2030-01-30', '07:00', 60)
      at('2030-02-06T22:00:00Z')
      expect((await call('rules-report', null, {})).body).toEqual({ status: 'nothing to do' })
      expect(mails).toEqual([])
    })

    it('tries a failed email again, half an hour later at the soonest, and never for someone else', async () => {
      await trade('2030-02-04', '07:00', 60)
      await db.exec(`insert into trades (user_id, symbol, asset_type, side, date, time, entry_price, net_pnl) values ('${friend}', 'MNQ', 'futures', 'long', '2030-02-05', '07:00', 1, 9)`)
      broken = '/auth/v1/admin/users/'
      at('2030-02-16T22:00:00Z')
      expect(await call('rules-report', friend, {})).toMatchObject({ status: 502, body: { email: 'failed' } })
      expect((await saved())[0]).toMatchObject({ slug: 'rules-2030-02-01', mail: 'failed', summary: expect.stringMatching(/1 of 1 trade\./) })
      broken = ''
      at('2030-02-16T22:20:00Z')
      expect((await call('rules-report', null, {})).body.email).toBe('just tried')
      at('2030-02-16T23:00:00Z')
      expect((await call('rules-report', null, {})).body.email).toBe('sent')
      expect(mails.map(m => m.to)).toEqual([['owner@example.com']])
      expect((await saved()).map(r => r.mail)).toEqual(['sent', 'sent', ''])
      expect(await n('reports', `user_id <> '${owner}'`)).toBe(0)
    })

    it('says that it failed without saying why to the caller', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      broken = '/rest/v1/trades'
      at('2030-03-01T22:00:00Z')
      const r = await call('rules-report', null, {})
      expect([r.status, r.body]).toEqual([500, { error: 'the rules check failed; the function’s log says why' }])
      expect(log).toHaveBeenCalledWith('rules check: trades: not now')
      log.mockRestore()
    })
  })

  it('answers the owner only about signals and past days', async () => {
    for (const body of [{ test: true }, { date: '2030-01-07' }]) {
      expect((await call('market-signals', null, body)).status).toBe(401)
      expect((await call('market-signals', friend, body)).status).toBe(403)
    }
    expect(mails).toEqual([])
    expect(await call('market-signals', owner, { test: true })).toMatchObject({ status: 200, body: { to: 'owner@example.com' } })
    expect(mails.map(m => m.to)).toEqual([['owner@example.com']])
    expect(await call('market-signals', owner, { date: '2030-01-07' })).toMatchObject({ status: 200, body: { day: '2030-01-07', outcomes: expect.any(Array) } })
  })

  it('still lets the schedule in with the public key', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-01-05T15:00:00Z') }) // a Saturday: neither has anything to do
    try {
      expect(await call('market-signals', null, {})).toMatchObject({ status: 200, body: { status: expect.stringMatching(/outside/) } })
      expect(await call('weekly-backup', null, {})).toMatchObject({ status: 200, body: { status: expect.stringMatching(/outside/) } })
    } finally { vi.useRealTimers() }
  })
})
