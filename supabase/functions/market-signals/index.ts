// Morning check for market signals: the stat hunt's hits that can be known by 11:00 ET
// (./setups.ts; the quiet-overnight rules are in ./signal.ts). pg_cron calls this every
// 15 minutes on weekdays (supabase/migrations/20261216000200_market_signals_all_setups.sql);
// outside 5:00-11:00 ET it returns at once. Each run reads today's bars so far from
// Yahoo (10 minutes behind) and the days before from market_days, then decides every
// setup that can be decided by now and hasn't been. A decision (fired or not) is saved
// once to market_signals: the web banner, Calendar badges and Stats read that. When
// one fires, everyone who turned signal emails on in Settings (signal_alert_prefs) gets
// an email with a calendar invite, once per setup per day (signal_alert_sends).
//
// Other ways in:
//   POST {"date":"YYYY-MM-DD"} - recompute a past day from stored bars as of 11:00 ET;
//                                returns every setup's result, writes and sends nothing.
//   POST {"test":true}         - signed-in users only (Settings' "Send a test email"):
//                                emails the caller a sample alert. Once per 2 minutes.
//
// Email goes out through AgentMail. Secrets (Edge Functions -> Secrets):
//   AGENTMAIL_API_KEY  (am_...)
//   AGENTMAIL_INBOX    the sending inbox's address, e.g. journal-alerts@agentmail.to
//   APP_URL            optional; the journal's address for links
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { addDays, base64Utf8, buildAlertEmail, buildAlertInvite, etDate, etToUtc, type Bar } from './signal.ts'
import {
  dayDetail, evaluateSetups, inScanWindow, inviteSummary, notFiredText, setupLines, setupMeta, SETUP_IDS,
  type SetupId, type SetupRow,
} from './setups.ts'

const SYMBOL = 'MNQ'
const TICKER = 'MNQ=F'
const APP_URL = Deno.env.get('APP_URL') ?? 'https://trading-journal-kappa-taupe.vercel.app'
const ROW = 'trading_day, signal, triggered, value, baseline, ratio, detail'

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

async function sendAlert(row: SetupRow, to: string, test: boolean): Promise<void> {
  const key = Deno.env.get('AGENTMAIL_API_KEY')
  const inbox = Deno.env.get('AGENTMAIL_INBOX')
  if (!key || !inbox) throw new Error('email is not set up (AGENTMAIL_API_KEY / AGENTMAIL_INBOX secrets)')
  const meta = setupMeta(row.signal)!
  const lines = setupLines(row)
  const { subject, text, html } = buildAlertEmail(lines, row.trading_day, APP_URL, test)
  const ics = buildAlertInvite({
    uid: row.signal.replace(/_/g, '-'), day: row.trading_day, lines, summary: inviteSummary(row),
    start: meta.event[0], end: meta.event[1], organizer: inbox, attendee: to, appUrl: APP_URL, now: new Date(), test,
  })
  const res = await fetch(`https://api.agentmail.to/v0/inboxes/${encodeURIComponent(inbox)}/messages/send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      to: [to], subject, text, html, labels: ['market-signal'],
      attachments: [{ filename: 'invite.ics', content_type: 'text/calendar; method=REQUEST; charset=UTF-8', content: base64Utf8(ics) }],
    }),
  })
  if (!res.ok) throw new Error(`AgentMail ${res.status}: ${(await res.text()).slice(0, 200)}`)
}

// Email one fired signal to everyone opted in who hasn't had it yet today.
async function emailOptedIn(supabase: SupabaseClient, row: SetupRow) {
  const [{ data: prefs, error: pe }, { data: sent, error: se }] = await Promise.all([
    supabase.from('signal_alert_prefs').select('user_id').eq('email', true),
    supabase.from('signal_alert_sends').select('user_id').eq('trading_day', row.trading_day).eq('signal', row.signal),
  ])
  if (pe || se) throw new Error((pe ?? se)!.message)
  const done = new Set((sent ?? []).map(s => s.user_id as string))
  let emailed = 0
  const errors: string[] = []
  for (const { user_id } of prefs ?? []) {
    if (done.has(user_id)) continue
    try {
      const { data, error } = await supabase.auth.admin.getUserById(user_id)
      const email = data?.user?.email
      if (error || !email) throw new Error(error?.message ?? 'user has no email')
      await sendAlert(row, email, false)
      await supabase.from('signal_alert_sends').insert({ trading_day: row.trading_day, signal: row.signal, user_id })
      emailed++
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }
  return { emailed, errors }
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v))
const toRow = (r: Record<string, unknown>): SetupRow => ({
  trading_day: r.trading_day as string, signal: r.signal as SetupId,
  value: num(r.value), baseline: num(r.baseline), ratio: num(r.ratio), detail: (r.detail ?? {}) as SetupRow['detail'],
})

Deno.serve(async (req: Request) => {
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const log = (day: string, signal: string, status: 'ok' | 'skipped' | 'error' | 'test', detail: string) =>
    supabase.from('market_signal_runs').insert({ trading_day: day, signal, status, detail: detail.slice(0, 500) })
  let body: { date?: string; test?: boolean } = {}
  try { body = await req.json() } catch { /* cron sends {} */ }
  const now = new Date()

  // ---- Test email: signed-in user, to themselves ----
  if (body.test) {
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
    const { data: auth } = await supabase.auth.getUser(token)
    const user = auth?.user
    if (!user?.email) return json({ error: 'sign in to send a test' }, 401)
    const { data: recent } = await supabase.from('market_signal_runs').select('ran_at')
      .eq('status', 'test').eq('detail', `test to ${user.id}`).gte('ran_at', new Date(now.getTime() - 2 * 60_000).toISOString()).limit(1)
    if (recent?.length) return json({ error: 'a test was sent less than 2 minutes ago' }, 429)
    const { data: last } = await supabase.from('market_signals').select(ROW)
      .eq('triggered', true).order('trading_day', { ascending: false }).order('created_at', { ascending: false }).limit(1).maybeSingle()
    const row: SetupRow = last ? toRow(last)
      : { trading_day: etDate(now), signal: 'quiet_overnight', value: 150, baseline: 300, ratio: 0.5, detail: { rthAvg: 380, typicalRange: 281 } }
    try {
      await sendAlert({ ...row, trading_day: etDate(now) }, user.email, true)
      await log(etDate(now), row.signal, 'test', `test to ${user.id}`)
      return json({ status: 'sent', to: user.email, signal: row.signal })
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      await log(etDate(now), row.signal, 'error', `test: ${detail}`)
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
      if (past) return json({ day, as_of: asOf.toISOString(), outcomes })

      const { data: loggedSkips } = await supabase.from('market_signal_runs').select('signal')
        .eq('trading_day', day).eq('status', 'skipped')
      const skippedBefore = new Set((loggedSkips ?? []).map(r => r.signal as string))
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

    // Email every signal that fired today to anyone opted in who hasn't had it.
    let emailed = 0
    const errors: string[] = []
    for (const r of saved.values()) {
      if (!r.triggered) continue
      const res = await emailOptedIn(supabase, toRow(r))
      emailed += res.emailed
      errors.push(...res.errors)
    }
    if (errors.length) await log(day, 'email', 'error', `email: ${errors.join('; ')}`)
    return json({ status: 'ok', day, results, fired: [...saved.values()].filter(r => r.triggered).map(r => r.signal), emailed, errors })
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e)
    await log(day, 'all', 'error', detail)
    return json({ status: 'error', detail }, 500)
  }
})
