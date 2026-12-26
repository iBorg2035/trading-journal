// An empty Supabase project for tests, set up from the migration files the way SETUP.md says.
//
// The database is a real Postgres 17, like the live one (PGlite 0.3; later versions of it
// run a newer Postgres). Supabase's own parts are simple stand-ins: sign-in, storage, the
// scheduler, and what supabase-js talks to: the web API (`api`) and the rest (`cloud`).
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
  create table auth.users (id uuid primary key default gen_random_uuid(), email varchar(255), created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb);
  alter table storage.objects enable row level security; grant all on storage.objects to authenticated, service_role;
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

// Someone making an account, as Supabase does it. Uninvited: whatever the guest list says.
export const join = async (db: PGlite, email: string | null) =>
  (await db.query<{ id: string }>('insert into auth.users (email) values ($1) returning id', [email])).rows[0].id

// A person with an account: the project's first one is its owner, anyone later was invited.
let people = 0
export async function signIn(db: PGlite, email = `person${++people}@example.com`): Promise<string> {
  const list = (await db.query<{ is: boolean }>(`select to_regclass('public.invites') is not null as is`)).rows[0].is
  if (list) await db.query('insert into invites (email) values ($1) on conflict do nothing', [email])
  return join(db, email)
}

// Run something as a signed-in person (null: signed out), with the privacy rules on.
export const as = <T>(db: PGlite, who: string | null, sql: string, args: unknown[] = []): Promise<T[]> => db.transaction(async tx => {
  await tx.exec(`set local role ${who ? 'authenticated' : 'anon'}; set local request.jwt.claim.sub = '${who ?? ''}'`)
  return (await tx.query<T>(sql, args)).rows
})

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

// Saving, changing and deleting. A person only needs the right to read a table when they ask for
// the rows back, so those are only asked for when the request does.
async function write(db: PGlite, method: string, table: string, q: URLSearchParams, body: string, prefer: string, filters: string[]): Promise<string> {
  const t = `public.${id(table)}`, back = prefer.includes('return=representation')
  const rows = [JSON.parse(body || '{}')].flat() as Record<string, unknown>[]
  const cols = [...new Set(rows.flatMap(r => Object.keys(r)))].map(id), kept = filters.length ? `where ${filters.join(' and ')}` : ''
  if (method !== 'POST' && !filters.length) throw new Error(`${method} ${table} would touch every row`)
  let sql = `delete from ${t} ${kept}`
  if (method === 'PATCH') sql = `update ${t} set ${cols.map(c => `${c} = v.${c}`).join(', ')} from json_populate_record(null::${t}, ${lit(JSON.stringify(rows[0]))}::json) v ${kept.replaceAll(/(^where |and |not \()"/g, `$1${t}."`)}`
  if (method === 'POST') {
    sql = `insert into ${t} (${cols.join(', ')}) select ${cols.join(', ')} from json_populate_recordset(null::${t}, ${lit(JSON.stringify(rows))}::json)`
    if (prefer.includes('resolution=')) {
      const key = q.get('on_conflict')?.split(',').map(id) ?? (await db.query<{ c: string }>(
        `select quote_ident(a.attname) c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey) where i.indisprimary and i.indrelid = ${lit(t)}::regclass`)).rows.map(r => id(r.c))
      sql += ` on conflict (${key.join(', ')}) do ${prefer.includes('merge-duplicates') ? `update set ${cols.map(c => `${c} = excluded.${c}`).join(', ')}` : 'nothing'}`
    }
  }
  const cs = q.get('select') ?? '*'
  return back ? `with x as (${sql} returning ${t}.*) select coalesce(json_agg(t), '[]')::text r from (select ${cs === '*' ? '*' : cs.split(',').map(id).join(', ')} from x) t` : sql
}

const asRole = (who: string | null) => `set local role ${who === 'service_role' ? who : who ? 'authenticated' : 'anon'}; set local request.jwt.claim.sub = ${lit(who === 'service_role' ? '' : who ?? '')}`
const STATUS: Record<string, number> = { '42883': 404, '42P01': 404, '42501': 403, '23505': 409, '23503': 409 }

// Supabase's web API over this database: a `fetch` for supabase-js. Answers as `who` (null:
// signed out), so the privacy rules apply; 'service_role' gets past them, like the secret key.
// `seen` collects what was asked.
export const api = (db: PGlite, who: string | null, seen: string[] = []): typeof fetch => async (input, init) => {
  const req = new Request(input, init), url = new URL(req.url), name = url.pathname.split('/rest/v1/')[1]
  seen.push(name)
  const q = url.searchParams, one = req.headers.get('accept')?.includes('pgrst.object')
  const filters = name.startsWith('rpc/') ? [] : [...q].filter(([k]) => !['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'].includes(k)).map(([k, v]) => where(k, v))
  let sql: string
  if (name.startsWith('rpc/')) {
    const args = req.method === 'GET' ? Object.fromEntries(q) : JSON.parse(await req.text() || '{}') as Record<string, unknown>
    sql = `select to_json(public.${id(name.slice(4))}(${Object.entries(args).map(([k, v]) => `${id(k)} => ${lit(typeof v === 'object' ? JSON.stringify(v) : v)}`).join(', ')}))::text r`
  } else if (req.method !== 'GET') {
    sql = await write(db, req.method, name, q, await req.text(), req.headers.get('prefer') ?? '', filters)
  } else {
    const cols = q.get('select') ?? '*'
    const order = (q.get('order') ?? '').split(',').filter(Boolean).map(o => {
      const [col, ...how] = o.split('.')
      return `${id(col)}${how.includes('desc') ? ' desc' : ''}${how.includes('nullslast') ? ' nulls last' : how.includes('nullsfirst') ? ' nulls first' : ''}`
    })
    sql = `select coalesce(json_agg(t), '[]')::text r from (select ${cols === '*' ? '*' : cols.split(',').map(id).join(', ')} from public.${id(name)}
      ${filters.length ? `where ${filters.join(' and ')}` : ''} ${order.length ? `order by ${order.join(', ')}` : ''}
      limit ${Number(q.get('limit') ?? 1000)} offset ${Number(q.get('offset') ?? 0)}) t`
  }
  const send = (status: number, body: string | null) => new Response(body, { status, headers: { 'content-type': 'application/json' } })
  try {
    const row = await db.transaction(async tx => {
      await tx.exec(asRole(who))
      return (await tx.query<{ r: string }>(sql)).rows[0]
    })
    if (!row) return send(204, null) // saved, and nothing was asked back
    const { r } = row
    if (!one) return send(200, r ?? 'null')
    const rows = JSON.parse(r) as unknown[]
    return rows.length === 1 ? send(200, JSON.stringify(rows[0])) : send(406, JSON.stringify({ code: 'PGRST116', message: 'not one row' }))
  } catch (e) {
    const { code, message } = e as { code?: string; message: string }
    return send(STATUS[code ?? ''] ?? 400, JSON.stringify({ code, message }))
  }
}

// All of Supabase that the site and the online functions use: the web API, whose token that is,
// deleting people, and files. Here a token is simply the person's id, and SECRET the secret key.
export const SECRET = 'sb_secret_made_up'
export const cloud = (db: PGlite, seen?: string[]): typeof fetch => async (input, init) => {
  const req = new Request(input, init), p = decodeURIComponent(new URL(req.url).pathname)
  const token = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '', admin = req.headers.get('apikey') === SECRET
  const who = admin ? 'service_role' : /^[0-9a-f-]{36}$/.test(token) ? token : null
  const send = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (p.startsWith('/rest/v1/')) return api(db, who, seen)(req)

  const person = async (key: string) => (await db.query<{ id: string; email: string }>('select id, email from auth.users where id::text = $1', [key])).rows[0]
  if (p === '/auth/v1/user') {
    const u = await person(token)
    return u ? send(200, { ...u, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2030-01-01T00:00:00Z' }) : send(403, { code: 'bad_jwt', message: 'invalid JWT' })
  }
  if (p.startsWith('/auth/v1/admin/users/') && admin) {
    const u = await person(p.split('/').at(-1)!)
    if (!u) return send(404, { code: 'user_not_found', message: 'User not found' })
    if (req.method !== 'DELETE') return send(200, u)
    // The real one refuses while they own files.
    const files = (await db.query('select 1 from storage.objects where name like $1 limit 1', [`${u.id}/%`])).rows.length
    const e = files ? 'files' : await db.query('delete from auth.users where id = $1', [u.id]).then(() => null, (x: Error) => x.message)
    return e ? send(500, { code: 'unexpected_failure', message: 'Database error deleting user' }) : send(200, {})
  }

  const [, act, bucket, name] = /^\/storage\/v1\/object\/(?:(list)\/)?([^/]+)(?:\/(.+))?$/.exec(p) ?? []
  const sql = <T>(text: string, args: unknown[]) => db.transaction(async tx => { await tx.exec(asRole(who)); return (await tx.query<T>(text, args)).rows })
  try {
    if (act === 'list') { // one folder at a time: the files in it, and the folders without an id
      const { prefix, limit, offset } = await req.json() as { prefix: string; limit: number; offset: number }
      const all = await sql<{ id: string; name: string }>('select id, name from storage.objects where bucket_id = $1 and name like $2 order by name', [bucket, `${prefix}/%`])
      const here = new Map(all.map(o => { const [first, ...rest] = o.name.slice(prefix.length + 1).split('/'); return [first, rest.length ? null : o.id] }))
      return send(200, [...here].map(([n, id]) => ({ name: n, id })).slice(offset, offset + limit))
    }
    if (bucket && req.method === 'DELETE') {
      const { prefixes } = await req.json() as { prefixes: string[] }
      return send(200, await sql('delete from storage.objects where bucket_id = $1 and name = any ($2) returning name', [bucket, prefixes]))
    }
    if (bucket && name && req.method === 'POST') {
      const size = (await req.arrayBuffer()).byteLength
      await sql('insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3)', [bucket, name, JSON.stringify({ size })])
      return send(200, { Key: `${bucket}/${name}`, Id: name })
    }
  } catch (e) { return send(400, { statusCode: '403', error: 'Unauthorized', message: (e as Error).message }) }
  return send(404, { message: `the stand-in Supabase doesn't know ${req.method} ${p}` })
}
