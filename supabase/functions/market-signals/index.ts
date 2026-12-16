// Morning check for market signals (first one: quiet overnight; the logic is in
// ./signal.ts). pg_cron calls this every 5 minutes on weekday mornings
// (supabase/migrations/20261216000000_market_signals.sql); outside 9:40-10:30 ET it
// returns at once. Inside the window it decides today's signal once — as soon as
// Yahoo's 10-minute-delayed bars reach 9:29 — saves it to market_signals (the web
// banner and Calendar badges read that), and if it fired, emails everyone who turned
// signal emails on in Settings (signal_alert_prefs), each with a calendar invite.
// Each person is emailed once a day (signal_alert_sends), so later runs only pick up
// someone who switched emails on after the first send.
//
// Other ways in:
//   POST {"date":"YYYY-MM-DD"} - recompute a past day from stored bars; returns the
//                                numbers, writes and sends nothing.
//   POST {"test":true}         - signed-in users only (Settings' "Send a test email"):
//                                emails the caller a sample alert. Once per 2 minutes.
//
// Email goes out through AgentMail. Secrets (Edge Functions -> Secrets):
//   AGENTMAIL_API_KEY  (am_...)
//   AGENTMAIL_INBOX    the sending inbox's address, e.g. journal-alerts@agentmail.to
//   APP_URL            optional; the journal's address for links
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import {
  addDays, baselines, base64Utf8, buildEmail, buildInvite, dayStats, etDate, etToUtc, evaluate,
  inMorningWindow, overnightReady, type Bar, type SignalRow,
} from './signal.ts'

const SYMBOL = 'MNQ'
const TICKER = 'MNQ=F'
const SIGNAL = 'quiet_overnight'
const APP_URL = Deno.env.get('APP_URL') ?? 'https://trading-journal-kappa-taupe.vercel.app'

// Today's overnight session so far: 18:00 ET yesterday -> 9:30 ET today.
async function fetchOvernight(day: string): Promise<Bar[]> {
  const from = etToUtc(addDays(day, -1), 18, 0)
  const to = etToUtc(day, 9, 30)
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

async function sendAlert(row: SignalRow, to: string, test: boolean): Promise<void> {
  const key = Deno.env.get('AGENTMAIL_API_KEY')
  const inbox = Deno.env.get('AGENTMAIL_INBOX')
  if (!key || !inbox) throw new Error('email is not set up (AGENTMAIL_API_KEY / AGENTMAIL_INBOX secrets)')
  const { subject, text, html } = buildEmail(row, APP_URL, test)
  const ics = buildInvite({ row, organizer: inbox, attendee: to, appUrl: APP_URL, now: new Date(), test })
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

// Email today's fired signal to everyone opted in who hasn't had it yet.
async function emailOptedIn(supabase: SupabaseClient, row: SignalRow) {
  const [{ data: prefs, error: pe }, { data: sent, error: se }] = await Promise.all([
    supabase.from('signal_alert_prefs').select('user_id').eq('email', true),
    supabase.from('signal_alert_sends').select('user_id').eq('trading_day', row.trading_day).eq('signal', SIGNAL),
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
      await supabase.from('signal_alert_sends').insert({ trading_day: row.trading_day, signal: SIGNAL, user_id })
      emailed++
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }
  return { emailed, errors }
}

Deno.serve(async (req: Request) => {
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const log = (day: string, status: 'ok' | 'skipped' | 'error' | 'test', detail: string) =>
    supabase.from('market_signal_runs').insert({ trading_day: day, signal: SIGNAL, status, detail: detail.slice(0, 500) })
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
    const { data: last } = await supabase.from('market_signals').select('trading_day, value, baseline, ratio, detail')
      .eq('signal', SIGNAL).eq('triggered', true).order('trading_day', { ascending: false }).limit(1).maybeSingle()
    const row: SignalRow = last ?? { trading_day: etDate(now), value: 150, baseline: 300, ratio: 0.5, detail: { rthAvg: 380, typicalRange: 281 } }
    try {
      await sendAlert({ ...row, trading_day: etDate(now) }, user.email, true)
      await log(etDate(now), 'test', `test to ${user.id}`)
      return json({ status: 'sent', to: user.email })
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      await log(etDate(now), 'error', `test: ${detail}`)
      return json({ error: detail }, 502)
    }
  }

  // ---- A past day, recomputed from stored bars (read-only) ----
  const past = body.date
  if (past !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(past)) return json({ error: 'date must be YYYY-MM-DD' }, 400)
  const day = past ?? etDate(now)
  if (!past && !inMorningWindow(now)) return json({ status: 'outside the 9:40-10:30 ET weekday window' })

  try {
    let { data: row } = await supabase.from('market_signals').select('trading_day, triggered, value, baseline, ratio, detail')
      .eq('trading_day', day).eq('signal', SIGNAL).maybeSingle()

    if (!row || past) {
      const { data: hist, error } = await supabase.from('market_days').select('trading_day, bars')
        .eq('symbol', SYMBOL).lt('trading_day', day).gte('trading_day', addDays(day, -45)).order('trading_day')
      if (error) throw new Error(error.message)
      const base = baselines((hist ?? []).map(h => dayStats(h.trading_day as string, h.bars as Bar[])))
      let bars: Bar[]
      if (past) {
        const { data } = await supabase.from('market_days').select('bars').eq('symbol', SYMBOL).eq('trading_day', day).maybeSingle()
        bars = (data?.bars as Bar[] | undefined) ?? []
      } else {
        bars = await fetchOvernight(day)
      }
      const today = dayStats(day, bars)
      if (!past && !overnightReady(today, day, now)) {
        return json({ status: 'waiting for the 9:29 bar', last_bar: today.onLast && new Date(today.onLast * 1000).toISOString() })
      }
      const ev = evaluate(today, base)
      if (past) return json({ day, evaluation: ev, baselines: base, overnight_bars: today.onBars })
      if (!ev.ok) {
        const { data: seen } = await supabase.from('market_signal_runs').select('id').eq('trading_day', day).eq('status', 'skipped').limit(1)
        if (!seen?.length) await log(day, 'skipped', ev.reason)
        return json({ status: 'skipped', reason: ev.reason })
      }
      const { data: saved, error: insErr } = await supabase.from('market_signals').upsert({
        trading_day: day, signal: SIGNAL, triggered: ev.triggered,
        value: ev.onRange, baseline: ev.onAvg, ratio: ev.ratio,
        detail: { rthAvg: ev.rthAvg, typicalRange: ev.typicalRange, onBars: ev.onBars, window: [base.from, base.to], source: 'live' },
      }, { onConflict: 'trading_day,signal', ignoreDuplicates: true }).select('trading_day, triggered, value, baseline, ratio, detail').maybeSingle()
      if (insErr) throw new Error(insErr.message)
      if (!saved) { // another run saved it first
        ({ data: row } = await supabase.from('market_signals').select('trading_day, triggered, value, baseline, ratio, detail')
          .eq('trading_day', day).eq('signal', SIGNAL).single())
      } else {
        row = saved
        await log(day, 'ok', `${ev.triggered ? 'QUIET' : 'normal'}: overnight ${Math.round(ev.onRange)} pts = ${ev.ratio.toFixed(2)}x its 20-day average ${Math.round(ev.onAvg)}`)
      }
    }

    if (!row!.triggered) return json({ status: 'decided', triggered: false, ratio: row!.ratio })
    const { emailed, errors } = await emailOptedIn(supabase, row as SignalRow)
    if (errors.length) await log(day, 'error', `email: ${errors.join('; ')}`)
    return json({ status: 'decided', triggered: true, ratio: row!.ratio, emailed, errors })
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e)
    await log(day, 'error', detail)
    return json({ status: 'error', detail }, 500)
  }
})
