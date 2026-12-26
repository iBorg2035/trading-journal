// An empty Supabase project for tests, set up from the migration files the way SETUP.md says.
//
// The database is a real Postgres 17, like the live one (PGlite 0.3; later versions of it
// run a newer Postgres). Supabase's own parts are simple stand-ins: sign-in, storage, the
// scheduler, and the web API (`api`), which answers the requests supabase-js sends.
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'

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
const FOLDER = new URL('../../supabase/migrations/', import.meta.url)
export const NEW_REF = 'newprojectref0000000'
export const files = readdirSync(FOLDER).filter(f => f.endsWith('.sql')).sort().map(name => ({
  name,
  sql: readFileSync(new URL(name, FOLDER), 'utf8')
    .replaceAll('wdtcsoowgqpuirazapvw', NEW_REF)
    .replaceAll('__PUBLISHABLE_KEY__', 'sb_publishable_made_up')
    .replace(/create extension if not exists pg_(net|cron)[^;]*;/gi, ''), // the stand-ins above
}))

export async function emptyProject(): Promise<PGlite> {
  const db = new PGlite({ extensions: { uuid_ossp } })
  await db.exec(SUPABASE)
  return db
}

export const signIn = async (db: PGlite) =>
  (await db.query<{ id: string }>('insert into auth.users default values returning id')).rows[0].id

const id = (name: string) => `"${name.replaceAll('"', '')}"`
const lit = (v: unknown) => `'${String(v).replaceAll("'", "''")}'`
const OPS: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }

// One filter as supabase-js writes it: eq.5, not.is.null, in.(a,b)
function where(col: string, f: string): string {
  if (f.startsWith('not.')) return `not (${where(col, f.slice(4))})`
  const op = f.slice(0, f.indexOf('.')), v = f.slice(f.indexOf('.') + 1)
  if (op === 'is' && /^(null|true|false)$/.test(v)) return `${id(col)} is ${v}`
  if (op === 'in') return `${id(col)} in (${v.slice(1, -1).split(',').map(x => lit(x.replace(/^"|"$/g, ''))).join(', ') || 'null'})`
  if (OPS[op]) return `${id(col)} ${OPS[op]} ${lit(v)}`
  throw new Error(`the stand-in web API doesn't know the filter ${col}=${f}`)
}

// Supabase's web API over this database, for reads and function calls: a `fetch` for supabase-js.
// Answers as `who` (null: signed out), so the privacy rules apply. `seen` collects what was asked.
export const api = (db: PGlite, who: string | null, seen: string[] = []): typeof fetch => async (input, init) => {
  const req = new Request(input, init), url = new URL(req.url), name = url.pathname.split('/rest/v1/')[1]
  seen.push(name)
  const q = url.searchParams, one = req.headers.get('accept')?.includes('pgrst.object')
  let sql: string
  if (name.startsWith('rpc/')) {
    const args = req.method === 'GET' ? Object.fromEntries(q) : JSON.parse(await req.text() || '{}') as Record<string, unknown>
    sql = `select to_json(public.${id(name.slice(4))}(${Object.entries(args).map(([k, v]) => `${id(k)} => ${lit(typeof v === 'object' ? JSON.stringify(v) : v)}`).join(', ')}))::text r`
  } else {
    if (req.method !== 'GET') throw new Error(`the stand-in web API only reads (${req.method} ${name})`)
    const cols = q.get('select') ?? '*'
    const order = (q.get('order') ?? '').split(',').filter(Boolean).map(o => {
      const [col, ...how] = o.split('.')
      return `${id(col)}${how.includes('desc') ? ' desc' : ''}${how.includes('nullslast') ? ' nulls last' : how.includes('nullsfirst') ? ' nulls first' : ''}`
    })
    const filters = [...q].filter(([k]) => !['select', 'order', 'limit', 'offset'].includes(k)).map(([k, v]) => where(k, v))
    sql = `select coalesce(json_agg(t), '[]')::text r from (select ${cols === '*' ? '*' : cols.split(',').map(id).join(', ')} from public.${id(name)}
      ${filters.length ? `where ${filters.join(' and ')}` : ''} ${order.length ? `order by ${order.join(', ')}` : ''}
      limit ${Number(q.get('limit') ?? 1000)} offset ${Number(q.get('offset') ?? 0)}) t`
  }
  const send = (status: number, body: string) => new Response(body, { status, headers: { 'content-type': 'application/json' } })
  try {
    const { r } = await db.transaction(async tx => {
      await tx.exec(`set local role ${who ? 'authenticated' : 'anon'}; set local request.jwt.claim.sub = ${lit(who ?? '')}`)
      return (await tx.query<{ r: string }>(sql)).rows[0]
    })
    if (!one) return send(200, r ?? 'null')
    const rows = JSON.parse(r) as unknown[]
    return rows.length === 1 ? send(200, JSON.stringify(rows[0])) : send(406, JSON.stringify({ code: 'PGRST116', message: 'not one row' }))
  } catch (e) {
    const { code, message } = e as { code?: string; message: string }
    return send(code === '42883' || code === '42P01' ? 404 : 403, JSON.stringify({ code, message }))
  }
}
