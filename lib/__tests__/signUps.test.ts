// Sign-ups: who can make an account, what the owner and an invited person can each see and
// change, how much one person can store, and what deleting an account takes with it.
// This runs the setup files in a test database; all the data is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, emptyProject, files, join, signIn } from './project'
import { uploadProblem } from '../screenshotUrls'

const count = async (db: PGlite, who: string | null, table: string, where = 'true') =>
  (await as<{ n: number }>(db, who, `select count(*)::int n from ${table} where ${where}`))[0].n
const runAll = async (db: PGlite, from = '', to = '~') => {
  for (const f of files) if (f.name >= from && f.name < to) await db.exec(f.sql).catch(e => { throw new Error(`${f.name}: ${e.message}`) })
}
const SIGN_UPS = files.find(f => f.name.endsWith('_sign_ups.sql'))!

// One row in every table that belongs to a person, so nothing of theirs can be missed.
const everything = (me: string) => `
  with a as (insert into accounts (user_id, name, daily_loss_limit) values ('${me}', 'Sample', 600) returning id),
       t as (insert into trades (user_id, account_id, symbol, asset_type, side, date, entry_price) select '${me}', id, 'MNQ', 'futures', 'long', '2030-01-07', 20000 from a returning id),
       e as (insert into journal_entries (user_id, date, notes) values ('${me}', '2030-01-07', 'A day') returning id),
       r as (insert into rules (user_id, name) values ('${me}', 'A rule') returning id),
       jr as (insert into journal_rules (journal_entry_id, rule_id, followed) select e.id, r.id, true from e, r),
       js as (insert into journal_screenshots (user_id, trade_id, journal_entry_id, date, storage_path, filename) select '${me}', t.id, e.id, '2030-01-07', '${me}/a.png', 'a.png' from t, e),
       p as (insert into payouts (user_id, account_id, requested_on, amount) select '${me}', id, '2030-01-09', 100 from a)
  insert into prop_costs (user_id, account_id, spent_on, amount, category) select '${me}', id, '2030-01-01', 50, 'evaluation' from a;
  update accounts set daily_loss_limit = 500 where user_id = '${me}'; -- logged in settings_history
  insert into backtest_trades (user_id, symbol, asset_type, side, date, entry_price) values ('${me}', 'MNQ', 'futures', 'long', '2030-01-07', 20000);
  insert into notebook_entries (user_id, note) values ('${me}', 'A note');
  insert into trading_plan (user_id, plan_text) values ('${me}', 'The plan');
  insert into trading_goals (user_id, scope, period, profit_target) values ('${me}', 'lead', 'week', 100);
  insert into weekly_reviews (user_id, week_start) values ('${me}', '2030-01-07');
  insert into pretrade_checks (user_id, name) values ('${me}', 'A check');
  insert into account_settings (user_id) values ('${me}');
  insert into reports (user_id, slug, topic, title, summary, body, tested_on) values ('${me}', 'a', 'b', 'c', 'd', 'e', '2030-01-07');
  insert into backup_prefs (user_id, weekly) values ('${me}', true);
  insert into backup_runs (user_id, week) values ('${me}', '2030-01-06');
  insert into signal_alert_prefs (user_id, email) values ('${me}', true);
  insert into signal_alert_sends (user_id, trading_day, signal) values ('${me}', '2030-01-07', 'x');
  insert into ai_keys (person_id, sealed, last4) values ('${me}', '${'x'.repeat(40)}', 'abcd');
`

describe('sign-ups', () => {
  let db: PGlite, owner: string, guest: string
  // Every table in the journal that holds something of a person's, and which column says whose.
  const personal = async () => (await db.query<{ t: string; col: string }>(`
    select c.relname t, a.attname col from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname in ('user_id', 'person_id', 'owner_id') and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1`)).rows

  beforeAll(async () => {
    db = await emptyProject()
    await runAll(db)
    owner = await join(db, 'Owner@Example.com') // a new project: nobody has to invite the first person
    guest = await signIn(db, 'guest@example.com')
  }, 60_000)
  afterAll(() => db?.close())

  it('only lets in the first person and people on the guest list', async () => {
    expect(await as(db, owner, 'select public.is_owner() o')).toEqual([{ o: true }])
    expect(await as(db, guest, 'select public.is_owner() o')).toEqual([{ o: false }])
    for (const email of ['stranger@example.com', 'guest@example.com.evil.com', '', null]) {
      await expect(join(db, email)).rejects.toThrow('not on the guest list')
    }
    expect((await db.query<{ n: number }>('select count(*)::int n from auth.users')).rows[0].n).toBe(2)

    await as(db, owner, `insert into invites (email) values ('new.person@example.com')`)
    const joined = await join(db, 'New.Person@Example.com') // however they write it
    expect(await as(db, owner, `select person_id, joined_at is not null j from invites where email = 'new.person@example.com'`)).toEqual([{ person_id: joined, j: true }])
    expect(await as(db, joined, 'select public.is_owner() o')).toEqual([{ o: false }])
  })

  it('keeps the guest list and the owner out of everyone else’s reach', async () => {
    expect(await count(db, guest, 'invites')).toBe(0)
    expect(await count(db, guest, 'app_owner')).toBe(0)
    await expect(as(db, guest, `insert into invites (email) values ('friend@example.com')`)).rejects.toThrow(/row-level security/)
    expect(await as(db, guest, `delete from invites returning email`)).toEqual([])
    for (const who of [owner, guest]) {
      await expect(as(db, who, `insert into app_owner (one, owner_id) values (true, '${guest}')`)).rejects.toThrow(/permission denied/)
      await expect(as(db, who, `update app_owner set owner_id = '${guest}'`)).rejects.toThrow(/permission denied/)
      await expect(as(db, who, `select public.clear_person('${guest}')`)).rejects.toThrow(/permission denied/)
      await expect(as(db, who, `select public.check_invite()`)).rejects.toThrow(/permission denied/)
    }
    // Only the email can be filled in by hand, and only in the form it's compared in.
    await expect(as(db, owner, `insert into invites (email, person_id) values ('x@example.com', '${guest}')`)).rejects.toThrow(/permission denied/)
    await expect(as(db, owner, `insert into invites (email) values ('Mixed@Example.com')`)).rejects.toThrow(/check constraint/)
    await expect(as(db, owner, `insert into invites (email) values ('not an email')`)).rejects.toThrow(/check constraint/)
    for (const t of ['invites', 'app_owner', 'ai_keys']) await expect(count(db, null, t)).rejects.toThrow(/permission denied/)
    await expect(as(db, null, 'select public.is_owner()')).rejects.toThrow(/permission denied/)
  })

  it('shows market prices and signals to the owner only, and the calendar to everyone', async () => {
    await db.exec(`
      insert into market_days (symbol, trading_day, source, bars, bar_count) values ('MNQ', '2030-01-07', 'yahoo', '[]', 0);
      insert into market_capture_log (symbol, status) values ('MNQ', 'ok');
      insert into market_signals (trading_day, signal, triggered, value, baseline, ratio) values ('2030-01-07', 'quiet_overnight', true, 1, 2, 0.5);
      insert into market_signal_runs (trading_day, signal, status) values ('2030-01-07', 'quiet_overnight', 'ok'), ('2030-01-07', 'x', 'test');
      insert into market_events (source, date, kind, name) values ('fed', '2030-01-07', 'FOMC', 'A meeting');
      insert into market_calendar_syncs (source, status) values ('fed', 'ok');`)
    const market = ['market_days', 'market_capture_log', 'market_signals', 'market_signal_runs']
    for (const t of market) expect([t, await count(db, owner, t) > 0, await count(db, guest, t)]).toEqual([t, true, 0]) // (a setup file adds past signals)
    expect(await count(db, owner, 'market_signal_runs', `status = 'test'`)).toBe(0) // as before: tests name the person
    for (const t of ['market_events', 'market_calendar_syncs']) expect([t, await count(db, guest, t) > 0, await count(db, owner, t) === await count(db, guest, t)]).toEqual([t, true, true])

    const page = async (who: string) => (await as<{ p: Record<string, unknown> }>(db, who, `select public.open_page('2030-01-07', '2030-01-07') p`))[0].p
    expect(await page(owner)).toMatchObject({ owner: true, signals: [{ signal: 'quiet_overnight' }], capture: { ok: { detail: null } } })
    expect(await page(guest)).toMatchObject({ owner: false, signals: [], capture: { ok: null, failed: null }, calendar: { events: expect.arrayContaining([expect.objectContaining({ name: 'A meeting' })]) } })
  })

  // A table added later must be somebody's, or on this list on purpose.
  it('leaves no other table open to everyone who is signed in', async () => {
    const open = (await db.query<{ t: string }>(`select distinct tablename t from pg_policies
      where schemaname = 'public' and qual !~ 'auth\\.uid|is_owner' order by 1`)).rows.map(r => r.t)
    expect(open).toEqual(['market_calendar_syncs', 'market_events'])
  })

  it('lets only the owner turn on the emails that go out through their inbox', async () => {
    for (const [table, col] of [['backup_prefs', 'weekly'], ['signal_alert_prefs', 'email']]) {
      const turnOn = (who: string) => as(db, who, `insert into ${table} (user_id, ${col}) values ('${who}', true) returning ${col} v`)
      expect(await turnOn(owner)).toEqual([{ v: true }])
      await expect(turnOn(guest)).rejects.toThrow(/row-level security/)
    }
  })

  it('keeps each AI key to the person who saved it, and out of the backup', async () => {
    const save = (who: string, whose = who) => as(db, who, `insert into ai_keys (person_id, sealed, last4) values ('${whose}', '${'s'.repeat(60)}', 'wxyz')`)
    await save(guest)
    await expect(save(guest, owner)).rejects.toThrow(/row-level security/)
    expect([await count(db, guest, 'ai_keys'), await count(db, owner, 'ai_keys')]).toEqual([1, 0])
    expect(await as(db, owner, 'delete from ai_keys returning last4')).toEqual([])

    await save(owner)
    const { counts } = (await db.query<{ b: { counts: Record<string, number> } }>('select public.journal_backup($1) b', [owner])).rows[0].b
    expect(Object.keys(counts)).toContain('trades')
    for (const t of ['ai_keys', 'invites', 'app_owner']) expect(Object.keys(counts)).not.toContain(t)
  })

  it('stops one person from filling the database, but never the owner or the jobs', async () => {
    // Text that doesn't compress, so it takes the room it looks like it takes.
    const text = (kb: number) => `(select string_agg(md5(random()::text || j), '') from generate_series(1, ${kb * 32}) j)`
    const fill = (who: string, rows: number, kb = 1) => `insert into notebook_entries (user_id, note) select '${who}', ${text(kb)} from generate_series(1, ${rows}) i`
    await as(db, guest, fill(guest, 2500))                                   // about 2.6 MB
    await expect(as(db, guest, fill(guest, 1000))).rejects.toThrow('more than one person can keep here (3 MB of notebook entries)')
    expect(await count(db, guest, 'notebook_entries')).toBe(2500)            // nothing half saved
    await expect(as(db, guest, `update notebook_entries set note = note || reverse(note)`)).rejects.toThrow('more than one person can keep')
    await as(db, guest, 'delete from notebook_entries')
    await expect(as(db, guest, fill(guest, 1, 4000))).rejects.toThrow('more than one person can keep') // one huge note
    await as(db, guest, fill(guest, 10))
    await as(db, owner, fill(owner, 4000))
    await db.exec(fill(guest, 4000)) // as the scheduled jobs and the owner's bot write
    await db.exec('delete from notebook_entries')

    // Every table a person can add to has the limit, and so will one added later.
    const without = (await db.query<{ t: string }>(`select c.relname t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and has_table_privilege('authenticated', c.oid, 'INSERT') and exists (select 1 from pg_policies p where p.tablename = c.relname and p.cmd in ('ALL', 'INSERT') and p.with_check is not null)
      and not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'within_limit') order by 1`)).rows.map(r => r.t)
    expect(without).toEqual(['ai_keys']) // one short row each
  })

  it('stops one person from filling the journal days’ rule ticks', async () => {
    await as(db, guest, `insert into rules (user_id, name) select '${guest}', 'Rule ' || i from generate_series(1, 300) i`)
    await as(db, guest, `insert into journal_entries (user_id, date) select '${guest}', date '2020-01-01' + i from generate_series(1, 300) i`)
    await expect(as(db, guest, 'insert into journal_rules (journal_entry_id, rule_id, followed) select e.id, r.id, true from journal_entries e, rules r')).rejects.toThrow('3 MB of journal rules')
    await as(db, guest, 'delete from journal_entries')
    await as(db, guest, 'delete from rules')
  })

  it('gives each person 100 MB for screenshots, in their own folder', async () => {
    const add = (who: string, folder: string, mb: number) => as(db, who,
      `insert into storage.objects (bucket_id, name, metadata) values ('journal-screenshots', '${folder}/' || gen_random_uuid() || '.png', '{"size": ${mb * 1048576}}')`)
    await add(guest, guest, 60)
    await add(guest, guest, 45) // over by now: the size is only known once it's there
    expect(uploadProblem(await add(guest, guest, 1).then(() => '', (e: Error) => e.message))).toMatch(/is full \(100 MB\)/)
    await expect(add(guest, owner, 1)).rejects.toThrow(/row-level security/)
    for (let i = 0; i < 12; i++) await add(owner, owner, 10)
    expect([await count(db, guest, 'storage.objects'), await count(db, owner, 'storage.objects')]).toEqual([2, 12])
    await as(db, guest, `delete from storage.objects`)
    await add(guest, guest, 1)
  })

  it('deletes everything a person had, and nothing of the owner’s', async () => {
    const leaving = await signIn(db, 'leaving@example.com')
    await db.exec(`delete from ai_keys; delete from backup_prefs; delete from signal_alert_prefs`)
    await db.exec(everything(owner) + everything(leaving))
    const tables = await personal()
    const rows = async (who: string) => Object.fromEntries(await Promise.all(tables.map(async ({ t, col }) =>
      [t, (await db.query<{ n: number }>(`select count(*)::int n from ${t} where ${col} = $1`, [who])).rows[0].n])))
    const [before, theirs] = [await rows(owner), await rows(leaving)]
    for (const { t } of tables) if (t !== 'app_owner') expect([t, theirs[t]]).toEqual([t, 1]) // the sample has one of everything
    expect(await count(db, owner, 'journal_rules')).toBe(1)

    await db.query('select public.clear_person($1)', [leaving])
    await db.query('delete from auth.users where id = $1', [leaving])
    expect(Object.values(await rows(leaving)).every(n => n === 0)).toBe(true)
    expect(await rows(owner)).toEqual(before)
    expect((await db.query<{ n: number }>('select count(*)::int n from journal_rules')).rows[0].n).toBe(1)
    await expect(join(db, 'leaving@example.com')).rejects.toThrow('not on the guest list') // off the list too

    await expect(db.query('select public.clear_person($1)', [owner])).rejects.toThrow('never deleted')
    await expect(db.query('delete from auth.users where id = $1', [owner])).rejects.toThrow(/foreign key/)
  })

  it('can be run again without changing anything', async () => {
    const state = async () => JSON.stringify([
      (await db.query('select * from pg_policies order by schemaname, tablename, policyname')).rows,
      (await db.query(`select tgrelid::regclass::text t, tgname, pg_get_triggerdef(oid) d from pg_trigger where not tgisinternal order by 1, 2`)).rows,
      (await db.query('select * from app_owner')).rows, (await db.query('select * from invites order by email')).rows,
    ])
    const before = await state()
    await db.exec(SIGN_UPS.sql)
    expect(await state()).toBe(before)
    expect((await as<{ p: { owner: boolean } }>(db, owner, `select public.open_page('2030-01-07', '2030-01-07') p`))[0].p.owner).toBe(true)
  })
})

describe('turning sign-ups on in a journal that is already in use', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await emptyProject()
    await runAll(db, '', SIGN_UPS.name)
  }, 60_000)
  afterAll(() => db?.close())

  it('picks the person with the trades as the owner, and lists the other accounts', async () => {
    const [first, me, other] = [await join(db, 'oldest@example.com'), await join(db, 'me@example.com'), await join(db, 'Other@Example.com')]
    const trades = (who: string, n: number) => `insert into trades (user_id, symbol, asset_type, side, date, entry_price) select '${who}', 'MNQ', 'futures', 'long', '2030-01-07', 1 from generate_series(1, ${n});`
    await db.exec(trades(me, 5) + trades(other, 2))
    // a table that's only in the first project, open like the others were
    await db.exec(`create table edge_signals (id int); insert into edge_signals values (1); alter table edge_signals enable row level security;
      create policy "signed-in users read edge_signals" on edge_signals for select to authenticated using (true);`)
    expect(await count(db, other, 'edge_signals')).toBe(1)

    await db.exec(SIGN_UPS.sql)
    expect([await count(db, me, 'edge_signals'), await count(db, other, 'edge_signals')]).toEqual([1, 0])
    expect(await as(db, me, 'select public.is_owner() o')).toEqual([{ o: true }])
    expect(await as(db, me, 'select email, person_id, joined_at is not null j from invites order by email')).toEqual([
      { email: 'oldest@example.com', person_id: first, j: true }, { email: 'other@example.com', person_id: other, j: true },
    ])
    expect(await count(db, other, 'trades')).toBe(2) // still their own journal
  }, 30_000)
})
