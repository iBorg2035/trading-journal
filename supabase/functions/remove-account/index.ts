// Deletes an account and everything in it: your own (Settings' "Delete my account"), or anyone's
// if you're the owner (Settings' "People"). The owner's own journal is never deleted from here.
//
//   POST {"person": "<user id>"}  as a signed-in user
//
// Pictures go first, through the Storage API (the database can't delete files), then the rows
// that would stop the sign-in from being deleted (clear_person), then the sign-in itself, which
// takes the rest along, the invite included. If one of those fails, asking again carries on.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const APP_URL = Deno.env.get('APP_URL') ?? 'https://trading-journal-kappa-taupe.vercel.app'
const BUCKET = 'journal-screenshots'
const PAGE = 1000 // the most the Storage API lists or deletes in one go

// Settings calls this from the browser: only the journal itself and local dev may (same as
// market-signals).
const ORIGINS = new Set([APP_URL, 'http://localhost:3000'])
function corsHeaders(origin: string | null): Record<string, string> {
  return origin && ORIGINS.has(origin)
    ? {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    }
    : { Vary: 'Origin' }
}

// Every file in a folder and the folders under it.
async function filesIn(supabase: SupabaseClient, folder: string): Promise<string[]> {
  const found: string[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.storage.from(BUCKET).list(folder, { limit: PAGE, offset })
    if (error) throw new Error(`the pictures couldn't be listed (${error.message})`)
    for (const f of data) {
      const path = `${folder}/${f.name}`
      if (f.id) found.push(path)
      else found.push(...await filesIn(supabase, path)) // a folder
    }
    if (data.length < PAGE) return found
  }
}

async function remove(supabase: SupabaseClient, person: string): Promise<void> {
  const files = await filesIn(supabase, person)
  for (let i = 0; i < files.length; i += PAGE) {
    const { error } = await supabase.storage.from(BUCKET).remove(files.slice(i, i + PAGE))
    if (error) throw new Error(`the pictures couldn't be deleted (${error.message})`)
  }
  const rows = await supabase.rpc('clear_person', { p_person: person })
  if (rows.error) throw new Error(rows.error.message)
  const { error } = await supabase.auth.admin.deleteUser(person)
  if (error) throw new Error(`the sign-in couldn't be deleted (${error.message})`)
}

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req.headers.get('Origin'))
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default)

  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  const { person } = await req.json().catch(() => ({})) as { person?: unknown }
  const [{ data: auth }, { data: own, error }] = await Promise.all([
    supabase.auth.getUser(token),
    supabase.from('app_owner').select('owner_id').maybeSingle(),
  ])
  const me = auth?.user?.id
  if (!me) return json({ error: 'sign in again first' }, 401)
  if (typeof person !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(person)) return json({ error: 'say whose account, by user id' }, 400)
  if (error || !own) return json({ error: 'couldn’t check who the owner is' }, 500)
  if (person === own.owner_id) return json({ error: 'this is the owner’s journal, which is never deleted from here' }, 403)
  if (person !== me && me !== own.owner_id) return json({ error: 'only the owner can remove someone else' }, 403)

  try {
    await remove(supabase, person)
    return json({ status: 'deleted' })
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 502)
  }
})
