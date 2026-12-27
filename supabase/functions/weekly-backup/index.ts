// Weekly backup of the journal, by email. pg_cron calls this on Sunday afternoons
// (supabase/migrations/20261224000200_weekly_backup.sql); if the journal's owner has it on
// in Settings (backup_prefs), they get one email with a file holding everything they've put
// in the journal (./backup.ts). Each try is recorded in backup_runs, which Settings and the
// app's banner read; one that failed is tried again by the next hourly run.
//
// Other way in:
//   POST {"now":true} - the owner only (Settings' "Send one now"): emails them their own
//                       backup. Once per 2 minutes.
//
// Email goes out through AgentMail, with the secrets market-signals already uses:
// AGENTMAIL_API_KEY, AGENTMAIL_INBOX and, optionally, APP_URL.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { attachment, backupEmail, backupFile, backupWeek, type Counts } from './backup.ts'

const APP_URL = Deno.env.get('APP_URL') ?? 'https://trading-journal-kappa-taupe.vercel.app'

// "Send one now" calls this from the browser: only the journal itself and local dev may
// (same as market-signals).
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

async function send(to: string, sql: string, counts: Counts, userId: string, now: Date): Promise<number> {
  const key = Deno.env.get('AGENTMAIL_API_KEY')
  const inbox = Deno.env.get('AGENTMAIL_INBOX')
  if (!key || !inbox) throw new Error('email is not set up (AGENTMAIL_API_KEY / AGENTMAIL_INBOX secrets)')
  const file = backupFile(sql, userId, now)
  const res = await fetch(`https://api.agentmail.to/v0/inboxes/${encodeURIComponent(inbox)}/messages/send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to: [to], ...backupEmail(counts, now, APP_URL), labels: ['journal-backup'], attachments: [await attachment(file)] }),
  })
  if (!res.ok) throw new Error(`AgentMail ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return new TextEncoder().encode(file.text).length
}

type Outcome = { status: 'sent'; to: string } | { status: 'taken' } | { status: 'error'; detail: string }

// One person's backup, from claiming it to recording how it went.
async function backUp(supabase: SupabaseClient, userId: string, week: string | null, now: Date): Promise<Outcome> {
  const { data: run, error: claim } = await supabase.from('backup_runs').insert({ user_id: userId, week }).select('id').single()
  if (claim?.code === '23505') return { status: 'taken' } // this Sunday's was sent, or is being sent
  if (claim) return { status: 'error', detail: claim.message }
  const record = async (fields: Record<string, unknown>) => {
    const { error } = await supabase.from('backup_runs').update(fields).eq('id', run.id)
    if (error) console.error(`backup_runs ${run.id} not updated: ${error.message}`)
  }
  try {
    const [who, made] = await Promise.all([
      supabase.auth.admin.getUserById(userId),
      supabase.rpc('journal_backup', { p_user: userId }),
    ])
    const to = who.data?.user?.email
    if (who.error || !to) throw new Error(who.error?.message ?? 'this user has no email address')
    if (made.error) throw new Error(`couldn't read the journal: ${made.error.message}`)
    const { sql, counts } = made.data as { sql: string; counts: Counts }
    const bytes = await send(to, sql, counts, userId, now)
    await record({ status: 'sent', counts, bytes })
    return { status: 'sent', to }
  } catch (e) {
    const detail = (e instanceof Error ? e.message : String(e)).slice(0, 500)
    await record({ status: 'error', detail })
    return { status: 'error', detail }
  }
}

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req.headers.get('Origin'))
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default)
  let body: { now?: boolean } = {}
  try { body = await req.json() } catch { /* cron sends {} */ }
  const now = new Date()
  const minutesAgo = (n: number) => new Date(now.getTime() - n * 60_000).toISOString()

  // ---- "Send one now": a signed-in user, to themselves ----
  if (body?.now) {
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
    const [{ data: auth }, { data: own }] = await Promise.all([supabase.auth.getUser(token), supabase.from('app_owner').select('owner_id').maybeSingle()])
    if (!auth?.user) return json({ error: 'sign in to send a backup' }, 401)
    if (auth.user.id !== own?.owner_id) return json({ error: 'only the owner of this journal can send backups' }, 403)
    const { data: recent } = await supabase.from('backup_runs').select('id')
      .eq('user_id', auth.user.id).gte('started_at', minutesAgo(2)).limit(1)
    if (recent?.length) return json({ error: 'one was sent or tried less than 2 minutes ago' }, 429)
    const r = await backUp(supabase, auth.user.id, null, now)
    return r.status === 'error' ? json({ error: r.detail }, 502) : json(r)
  }

  // ---- Sunday's run ----
  const week = backupWeek(now)
  if (!week) return json({ status: 'outside Sunday 20:00-23:59 UTC' })
  // A run that died halfway never said how it went: count it as failed, so this one can
  // take over.
  await supabase.from('backup_runs').update({ status: 'error', detail: 'stopped before it finished' })
    .eq('status', 'sending').lt('started_at', minutesAgo(15))
  const [prefs, tries] = await Promise.all([
    supabase.from('backup_prefs').select('user_id').eq('weekly', true),
    supabase.from('backup_runs').select('user_id').eq('week', week).gte('started_at', minutesAgo(30)),
  ])
  if (prefs.error || tries.error) return json({ error: 'could not read who gets a backup' }, 500)
  // Anyone who has the site's public key can call this, so no more than one try per half hour each.
  const justTried = new Set(tries.data.map(r => r.user_id as string))
  const tally = { sent: 0, taken: 0, error: 0 }
  for (const { user_id } of prefs.data) {
    if (!justTried.has(user_id)) tally[(await backUp(supabase, user_id, week, now)).status]++
  }
  return json({ status: 'done', week, ...tally })
})
