// Morning check for market signals: the stat hunt's hits that can be known by 11:00 ET
// (./setups.ts; the quiet-overnight rules are in ./signal.ts). pg_cron calls this every
// 15 minutes on weekdays (supabase/migrations/20261216000200_market_signals_all_setups.sql);
// outside 5:00-11:00 ET it returns at once. Each run reads today's bars so far from
// Yahoo (10 minutes behind) and the days before from market_days, then decides every
// setup that can be decided by now and hasn't been. A decision (fired or not) is saved
// once to market_signals: the web banner, Calendar badges and Stats read that. When
// one fires, whoever turned signal emails on in Settings (signal_alert_prefs: only the
// owner can) gets one email per run listing every signal they haven't had yet today, with
// a calendar invite for the day's single "MNQ signals" event, which each later email
// updates (signal_alert_sends records which signals each person has had).
//
// The day's trade levels (./planEmail.ts, the Dashboard's trade plan) go to the same people
// once a day, in the first email from 9:45 ET that has the 9:30 open, above any signals.
//
// Other ways in, both for the journal's owner only (market prices are theirs alone):
//   POST {"date":"YYYY-MM-DD"} - recompute a past day from stored bars as of 11:00 ET;
//                                returns every setup's result and the trade levels as of
//                                9:45, writes and sends nothing.
//   POST {"test":true}         - Settings' "Send a test email": emails them the last day's
//                                signals. Once per 2 minutes.
//
// Email goes out through AgentMail. Secrets (Edge Functions -> Secrets):
//   AGENTMAIL_API_KEY  (am_...)
//   AGENTMAIL_INBOX    the sending inbox's address, e.g. journal-alerts@agentmail.to
//   APP_URL            optional; the journal's address for links
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { addDays, base64Utf8, buildAlertsEmail, buildAlertInvite, etDate, etToUtc, type Bar, type EmailLead } from './signal.ts'
import {
  alertBundle, dayDetail, evaluateSetups, inScanWindow, notFiredText, setupLines, SETUP_IDS,
  type SetupId, type SetupRow,
} from './setups.ts'
import { inPlanWindow, planLead, PLAN_SEND } from './planEmail.ts'
import { readLimits, type Limits } from './planRisk.ts'

const SYMBOL = 'MNQ'
const TICKER = 'MNQ=F'
const APP_URL = Deno.env.get('APP_URL') ?? 'https://trading-journal-kappa-taupe.vercel.app'
const ROW = 'trading_day, signal, triggered, value, baseline, ratio, detail'

// Settings' "Send a test email" calls this from the browser, which first sends a CORS
// preflight (OPTIONS) and then refuses any answer without Access-Control-* headers.
// Only the journal itself and local dev may call it from a page.
const ORIGINS = new Set([APP_URL, 'http://localhost:3000'])
export function corsHeaders(origin: string | null): Record<string, string> {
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

// Yahoo's 1-minute bars from `from` to `to`.
async function fetchBars(from: Date, to: Date): Promise<Bar[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(TICKER)}` +
    `?interval=1m&period1=${Math.floor(from.getTime() / 1000)}&period2=${Math.floor(to.getTime() / 1000)}`
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
  if (!res.ok) throw new Error(`Yahoo ${res.status}`)
  const r = (await res.json())?.chart?.result?.[0]
  const ts: number[] = r?.timestamp ?? []
  const q = r?.indicators?.quote?.[0] ?? {}
  const bars = new Map<number, Bar>()
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i]
    if (o == null || h == null || l == null || c == null) continue
    const t = Math.floor(ts[i] / 60) * 60
    if (t * 1000 < from.getTime() || t * 1000 >= to.getTime() || bars.has(t)) continue
    bars.set(t, [t, o, h, l, c, q.volume?.[i] ?? 0])
  }
  return [...bars.values()].sort((a, b) => a[0] - b[0])
}

// The weekday before `day` (holidays aren't known here; the setups use the last day
// that actually had a session, so a holiday with no bars is passed over).
function prevWeekday(day: string): string {
  let d = addDays(day, -1)
  while ([0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) d = addDays(d, -1)
  return d
}

// One email with every signal in `fresh`. Its invite is the day's one signals event,
// listing everything in `today`; `sequence` grows with each email of the day so
// calendars update that event instead of adding another. `lead` (the trade levels) goes
// first; an email with nothing else carries no invite.
async function sendAlerts(day: string, fresh: SetupRow[], today: SetupRow[], to: string, test: boolean, sequence: number, lead: EmailLead | null = null): Promise<void> {
  const key = Deno.env.get('AGENTMAIL_API_KEY')
  const inbox = Deno.env.get('AGENTMAIL_INBOX')
  if (!key || !inbox) throw new Error('email is not set up (AGENTMAIL_API_KEY / AGENTMAIL_INBOX secrets)')
  const b = fresh.length ? alertBundle(fresh, today) : null
  const { subject, text, html } = buildAlertsEmail(b?.sections ?? [], b?.names ?? [], day, APP_URL, test, lead)
  const ics = b && buildAlertInvite({
    uid: 'market-signals', day, lines: b.invite.lines, summary: b.invite.summary, start: b.invite.start, end: b.invite.end,
    organizer: inbox, attendee: to, appUrl: APP_URL, now: new Date(), test, sequence,
  })
  const res = await fetch(`https://api.agentmail.to/v0/inboxes/${encodeURIComponent(inbox)}/messages/send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      to: [to], subject, text, html, labels: ['market-signal'],
      ...(ics ? { attachments: [{ filename: 'invite.ics', content_type: 'text/calendar; method=REQUEST; charset=UTF-8', content: base64Utf8(ics) }] } : {}),
    }),
  })
  if (!res.ok) throw new Error(`AgentMail ${res.status}: ${(await res.text()).slice(0, 200)}`)
}

// Email each opted-in user, at most once per run, every signal that fired today that
// they haven't had yet, and the trade levels once. `leadFor` writes the levels against one
// person's own limits.
async function emailOptedIn(supabase: SupabaseClient, day: string, fired: SetupRow[], leadFor: ((limits: Limits) => EmailLead | null) | null) {
  const errors: string[] = []
  if (!fired.length && !leadFor) return { emailed: 0, plans: 0, errors }
  const [{ data: prefs, error: pe }, { data: sent, error: se }] = await Promise.all([
    supabase.from('signal_alert_prefs').select('user_id').eq('email', true),
    supabase.from('signal_alert_sends').select('user_id, signal').eq('trading_day', day),
  ])
  if (pe || se) throw new Error((pe ?? se)!.message)
  const had = new Map<string, Set<string>>()
  for (const s of sent ?? []) {
    const u = s.user_id as string
    if (!had.has(u)) had.set(u, new Set())
    had.get(u)!.add(s.signal as string)
  }
  let emailed = 0, plans = 0
  for (const { user_id } of prefs ?? []) {
    const got = had.get(user_id) ?? new Set<string>()
    const fresh = fired.filter(r => !got.has(r.signal))
    const plan = got.has(PLAN_SEND) || !leadFor ? null : leadFor(await readLimits(supabase, user_id, day))
    if (!fresh.length && !plan) continue
    try {
      const { data, error } = await supabase.auth.admin.getUserById(user_id)
      const email = data?.user?.email
      if (error || !email) throw new Error(error?.message ?? 'user has no email')
      await sendAlerts(day, fresh, fired, email, false, got.size, plan)
      const { error: ie } = await supabase.from('signal_alert_sends')
        .insert([...fresh.map(r => r.signal as string), ...(plan ? [PLAN_SEND] : [])].map(signal => ({ trading_day: day, signal, user_id })))
      if (ie) throw new Error(`sent, but not recorded: ${ie.message}`)
      emailed++
      if (plan) plans++
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }
  return { emailed, plans, errors }
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v))
const toRow = (r: Record<string, unknown>): SetupRow => ({
  trading_day: r.trading_day as string, signal: r.signal as SetupId,
  value: num(r.value), baseline: num(r.baseline), ratio: num(r.ratio), detail: (r.detail ?? {}) as SetupRow['detail'],
})

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req.headers.get('Origin'))
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default)
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
  const log = (day: string, signal: string, status: 'ok' | 'skipped' | 'error' | 'test', detail: string) =>
    supabase.from('market_signal_runs').insert({ trading_day: day, signal, status, detail: detail.slice(0, 500) })
  let body: { date?: string; test?: boolean } = {}
  try { body = await req.json() } catch { /* cron sends {} */ }
  const now = new Date()

  // The schedule asks for neither of these.
  let user: { id: string; email?: string } | null = null
  if (body.test || body.date !== undefined) {
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
    const [{ data: auth }, { data: own }] = await Promise.all([supabase.auth.getUser(token), supabase.from('app_owner').select('owner_id').maybeSingle()])
    user = auth?.user ?? null
    if (!user) return json({ error: 'sign in first' }, 401)
    if (user.id !== own?.owner_id) return json({ error: 'only for the owner of this journal' }, 403)
  }

  // ---- Test email: the owner, to themselves ----
  if (body.test) {
    if (!user?.email) return json({ error: 'your account has no email address' }, 400)
    const { data: recent } = await supabase.from('market_signal_runs').select('ran_at')
      .eq('status', 'test').eq('detail', `test to ${user.id}`).gte('ran_at', new Date(now.getTime() - 2 * 60_000).toISOString()).limit(1)
    if (recent?.length) return json({ error: 'a test was sent less than 2 minutes ago' }, 429)
    // Everything that fired on the last day anything did, as one email (a sample if nothing has).
    const { data: last } = await supabase.from('market_signals').select('trading_day')
      .eq('triggered', true).order('trading_day', { ascending: false }).limit(1).maybeSingle()
    const { data: lastRows } = last
      ? await supabase.from('market_signals').select(ROW).eq('trading_day', last.trading_day).eq('triggered', true)
      : { data: [] }
    const sample: SetupRow = { trading_day: '', signal: 'quiet_overnight', value: 150, baseline: 300, ratio: 0.5, detail: { rthAvg: 380, typicalRange: 281 } }
    const rows = (lastRows?.length ? lastRows.map(toRow) : [sample]).map(r => ({ ...r, trading_day: etDate(now) }))
    const what = rows.length === 1 ? rows[0].signal : 'several'
    try {
      await sendAlerts(etDate(now), rows, rows, user.email, true, 0)
      await log(etDate(now), what, 'test', `test to ${user.id}`)
      return json({ status: 'sent', to: user.email, signals: rows.map(r => r.signal) })
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      await log(etDate(now), what, 'error', `test: ${detail}`)
      return json({ error: detail }, 502)
    }
  }

  const past = body.date
  if (past !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(past)) return json({ error: 'date must be YYYY-MM-DD' }, 400)
  const day = past ?? etDate(now)
  if (!past && !inScanWindow(now)) return json({ status: 'outside the 5:00-11:00 ET weekday window' })

  try {
    // Today's decisions so far.
    const { data: savedRows, error: se } = await supabase.from('market_signals').select(ROW).eq('trading_day', day)
    if (se) throw new Error(se.message)
    const saved = new Map((savedRows ?? []).map(r => [r.signal as string, r]))
    const open = SETUP_IDS.filter(id => !saved.has(id))

    const results: Record<string, string> = {}
    let leadFor: ((limits: Limits) => EmailLead | null) | null = null
    if (open.length || past) {
      const { data: hist, error } = await supabase.from('market_days').select('trading_day, bars')
        .eq('symbol', SYMBOL).lt('trading_day', day).gte('trading_day', addDays(day, -45)).order('trading_day')
      if (error) throw new Error(error.message)
      const history = (hist ?? []).map(h => dayDetail(h.trading_day as string, h.bars as Bar[]))
      let todayBars: Bar[]
      let asOf = now
      if (past) {
        const { data } = await supabase.from('market_days').select('bars').eq('symbol', SYMBOL).eq('trading_day', day).maybeSingle()
        todayBars = (data?.bars as Bar[] | undefined) ?? []
        asOf = etToUtc(day, 11, 0)
      } else {
        // Fetch yesterday too when the nightly capture doesn't have it.
        const pw = prevWeekday(day)
        const haveYesterday = history.some(h => h.day === pw)
        const from = etToUtc(addDays(haveYesterday ? day : pw, -1), 18, 0)
        const to = new Date(Math.min(now.getTime(), etToUtc(day, 16, 0).getTime()))
        todayBars = await fetchBars(from, to)
        if (!haveYesterday) {
          const y = dayDetail(pw, todayBars)
          if (y.rthBars > 0) history.push(y)
        }
      }
      const outcomes = evaluateSetups(day, dayDetail(day, todayBars), history, asOf)
      if (past) {
        const early = etToUtc(day, 9, 35).getTime() / 1000 // what the feed has at 9:45
        const plan = planLead(day, history, todayBars.filter(b => b[0] < early), etToUtc(day, 9, 45), 'unread') // nobody's limits here
        return json({ day, as_of: asOf.toISOString(), outcomes, plan })
      }

      const { data: loggedSkips } = await supabase.from('market_signal_runs').select('signal')
        .eq('trading_day', day).eq('status', 'skipped')
      const skippedBefore = new Set((loggedSkips ?? []).map(r => r.signal as string))

      // The trade levels, 9:45 to 10:15 (the first-hour setups are always still open then, so
      // today's bars are here). A failure is logged and never holds up the signals.
      if (inPlanWindow(now)) {
        try {
          const p = planLead(day, history, todayBars, now, 'unread')
          results[PLAN_SEND] = p.state === 'ready' ? 'ready' : `${p.state}: ${p.reason}`
          if (p.state === 'ready') {
            leadFor = limits => { const q = planLead(day, history, todayBars, now, limits); return q.state === 'ready' ? q.lead : null }
          }
          else if (p.state === 'none' && !skippedBefore.has(PLAN_SEND)) await log(day, PLAN_SEND, 'skipped', p.reason)
        } catch (e) {
          results[PLAN_SEND] = 'error'
          await log(day, PLAN_SEND, 'error', e instanceof Error ? e.message : String(e))
        }
      }

      for (const o of outcomes) {
        if (!open.includes(o.id)) continue
        if (o.state === 'pending') { results[o.id] = 'pending'; continue }
        if (o.state === 'skipped') {
          results[o.id] = `skipped: ${o.reason}`
          if (!skippedBefore.has(o.id)) await log(day, o.id, 'skipped', o.reason)
          continue
        }
        const { data: ins, error: insErr } = await supabase.from('market_signals').upsert({
          trading_day: day, signal: o.id, triggered: o.triggered,
          value: o.value, baseline: o.baseline, ratio: o.ratio, detail: { ...o.detail, source: 'live' },
        }, { onConflict: 'trading_day,signal', ignoreDuplicates: true }).select(ROW).maybeSingle()
        if (insErr) throw new Error(insErr.message)
        if (ins) { // null when an overlapping run saved it first
          saved.set(o.id, ins)
          const row = toRow(ins)
          await log(day, o.id, 'ok', o.triggered ? `FIRED: ${setupLines(row).facts[0]}` : `not today: ${notFiredText(row)}`)
          results[o.id] = o.triggered ? 'fired' : 'not today'
        }
      }
    }

    // One email per opted-in user with whatever fired today that they haven't had, and the levels.
    const fired = [...saved.values()].filter(r => r.triggered).map(toRow)
    const { emailed, plans, errors } = await emailOptedIn(supabase, day, fired, leadFor)
    if (plans) await log(day, PLAN_SEND, 'ok', `trade levels emailed to ${plans}`)
    if (errors.length) await log(day, 'email', 'error', `email: ${errors.join('; ')}`)
    return json({ status: 'ok', day, results, fired: fired.map(r => r.signal), emailed, errors })
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e)
    await log(day, 'all', 'error', detail)
    return json({ status: 'error', detail }, 500)
  }
})
