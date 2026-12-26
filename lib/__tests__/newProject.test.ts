// Could the journal be rebuilt from nothing? This sets up an empty Supabase project the way
// SETUP.md says, then puts a backup file into it.
//
// The database is a real Postgres 17, like the live one (PGlite 0.3; later versions of it
// run a newer Postgres). Supabase's own parts are simple stand-ins: sign-in, storage, the
// scheduler. All the data is made up.
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { backupFile } from '@/supabase/functions/weekly-backup/backup'

const SUPABASE = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema extensions; create schema auth; create schema storage; create schema cron; create schema net;
  create extension "uuid-ossp" with schema extensions;
  set search_path = public, extensions;
  grant usage on schema public, auth, storage to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  create table auth.users (id uuid primary key default gen_random_uuid());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  create function storage.foldername(name text) returns text[] language sql as $$ select trim_array(string_to_array(name, '/'), 1) $$;
  create table cron.job (jobid bigint generated always as identity, jobname text unique, schedule text, command text);
  create function cron.schedule(text, text, text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values ($1, $2, $3) returning jobid $$;
  create function cron.unschedule(bigint) returns boolean language sql as $$ delete from cron.job where jobid = $1 returning true $$;
  create function cron.unschedule(text) returns boolean language sql as $$ delete from cron.job where jobname = $1 returning true $$;
  create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer) returns bigint language sql as $$ select 1::bigint $$;
`

// The setup files, with the new project's ref and key filled in by the command in SETUP.md.
const FOLDER = path.join(__dirname, '../../supabase/migrations')
const NEW_REF = 'newprojectref0000000'
const files = readdirSync(FOLDER).filter(f => f.endsWith('.sql')).sort().map(name => ({
  name,
  sql: readFileSync(path.join(FOLDER, name), 'utf8')
    .replaceAll('wdtcsoowgqpuirazapvw', NEW_REF)
    .replaceAll('__PUBLISHABLE_KEY__', 'sb_publishable_made_up')
    .replace(/create extension if not exists pg_(net|cron)[^;]*;/gi, ''), // the stand-ins above
}))

async function emptyProject() {
  const db = new PGlite({ extensions: { uuid_ossp } })
  await db.exec(SUPABASE)
  return db
}

const signIn = async (db: PGlite) =>
  (await db.query<{ id: string }>('insert into auth.users default values returning id')).rows[0].id

// One person's journal, with the kinds of value that are easy to damage on the way.
const journalOf = (me: string) => `
  insert into accounts (id, user_id, name, daily_loss_limit) values
    ('a0000000-0000-4000-8000-000000000001', '${me}', 'Sample evaluation', 600),
    ('a0000000-0000-4000-8000-000000000002', '${me}', 'Sample "funded" account', null);
  update accounts set daily_loss_limit = 500 where daily_loss_limit = 600; -- logged in settings_history
  insert into payouts (user_id, account_id, requested_on, amount) values ('${me}', 'a0000000-0000-4000-8000-000000000002', '2030-01-09', 1234.56);
  insert into trades (id, user_id, account_id, symbol, asset_type, side, date, time, exit_time, entry_price, entry_qty, exit_price, exit_qty, net_pnl, edges, mistakes, pretrade, notes) values
    ('b0000000-0000-4000-8000-000000000001', '${me}', 'a0000000-0000-4000-8000-000000000001', 'MNQ', 'futures', 'long', '2030-01-07', '09:31:07', '09:44:59', 20001.25, 2, 20010.3333333333, 2, 35.29,
      '{orb,weekend_gap}', '{"moved the stop, twice",late}', '{"checked": ["a", null], "ok": true}', $note$It's 100% "fine": $1, \\n, {x} and 📈
second line$note$),
    ('b0000000-0000-4000-8000-000000000002', '${me}', null, 'MNQ', 'futures', 'short', '2030-01-08', null, null, 20050, 1, null, null, null, '{}', null, null, '');
  insert into rules (id, user_id, name) values ('c0000000-0000-4000-8000-000000000001', '${me}', 'Wait for the open');
  insert into journal_entries (id, user_id, date, mood, notes) values ('d0000000-0000-4000-8000-000000000001', '${me}', '2030-01-07', 4, 'A calm day');
  insert into journal_rules (journal_entry_id, rule_id, followed) values ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', true);
  insert into journal_screenshots (user_id, trade_id, date, storage_path, filename) values ('${me}', 'b0000000-0000-4000-8000-000000000001', '2030-01-07', '${me}/chart.png', 'chart.png');
  insert into notebook_entries (user_id, note) values ('${me}', 'A note');
  insert into reports (user_id, slug, topic, title, summary, body, tested_on) values ('${me}', 'a-report', 'Setups', 'A report', 'The answer', $body$## Head
| a | b |
|---|---|
| 1 | "2" |$body$, '2030-01-07');
  insert into trading_plan (user_id, plan_text, blocked_sessions, entry_start, entry_end) values ('${me}', 'The plan', '{asia,ny_pm}', '05:00', '11:00');
`

// Every row of these tables, without what a restore is meant to change: the user id, and
// when a row was last updated.
async function rowsOf(db: PGlite, tables: string[], me: string) {
  const out: Record<string, string[]> = {}
  for (const t of tables) {
    const { rows } = await db.query<{ r: string }>(`select replace((to_jsonb(x) - 'updated_at')::text, $1, 'me') r from public.${t} x order by 1`, [me])
    out[t] = rows.map(x => x.r)
  }
  return out
}

describe('rebuilding the journal in a new Supabase project', () => {
  let old: PGlite, fresh: PGlite
  beforeAll(async () => { [old, fresh] = await Promise.all([emptyProject(), emptyProject()]) }, 60_000)
  afterAll(async () => { await Promise.all([old?.close(), fresh?.close()]) })

  it('runs every setup file on an empty database', async () => {
    for (const f of files) {
      await old.exec(f.sql).catch(e => { throw new Error(`${f.name}: ${e.message}`) })
    }
  }, 60_000)

  it('runs them all in one paste, with every table private and the jobs calling the new project', async () => {
    await fresh.exec(files.map(f => f.sql).join(''))

    const open = await fresh.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`)
    expect(open.rows).toEqual([])

    const jobs = (await fresh.query<{ jobname: string; command: string }>('select jobname, command from cron.job')).rows
    expect(jobs.map(j => j.jobname)).toContain('weekly-backup')
    for (const j of jobs) expect(j.command).toContain(`https://${NEW_REF}.supabase.co/`)
  }, 60_000)

  it('takes a backup file: the whole journal, under the new user id', async () => {
    const me = await signIn(old)
    await old.exec(journalOf(me))
    const { sql, counts } = (await old.query<{ b: { sql: string; counts: Record<string, number> } }>('select public.journal_backup($1) b', [me])).rows[0].b
    expect(counts).toMatchObject({ accounts: 2, trades: 2, payouts: 1, journal_entries: 1, journal_rules: 1, settings_history: 1, notebook_entries: 1, reports: 1 })
    const tables = Object.keys(counts), before = await rowsOf(old, tables, me)

    const newMe = await signIn(fresh)
    const file = backupFile(sql, me, new Date('2030-01-13T20:00:00Z')).text.replaceAll(me, newMe)
    await fresh.exec(file)
    expect(await rowsOf(fresh, tables, newMe)).toEqual(before)

    // Through the privacy rules, as the site reads it: my trades for me, none for anyone else.
    const seenBy = (who: string) => fresh.transaction(async tx => {
      await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${who}'`)
      return (await tx.query<{ n: number }>('select count(*)::int n from trades')).rows[0].n
    })
    expect([await seenBy(newMe), await seenBy(await signIn(fresh))]).toEqual([2, 0])

    // Reports: only their owner sees them, and the site can't change them.
    const reportsFor = (who: string, sql: string) => fresh.transaction(async tx => {
      await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${who}'`)
      return (await tx.query(sql)).rows.length
    })
    expect([await reportsFor(newMe, 'select 1 from reports'), await reportsFor(await signIn(fresh), 'select 1 from reports')]).toEqual([1, 0])
    await expect(reportsFor(newMe, `update reports set body = 'x'`)).rejects.toThrow(/permission denied/)

    // Lose some of it later on, and the same file puts it back.
    await fresh.exec(`delete from accounts where name = 'Sample evaluation'; delete from trades where time is null; delete from journal_entries`)
    expect(await rowsOf(fresh, tables, newMe)).not.toEqual(before)
    await fresh.exec(file)
    expect(await rowsOf(fresh, tables, newMe)).toEqual(before)
  }, 60_000)
})
