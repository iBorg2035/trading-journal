// The rules check: on the 1st and the 16th, how well the owner's trades of the half month
// before kept to their Trading Plan (./report.ts). pg_cron calls this
// (supabase/migrations/20261227000100_rules_report.sql). Each run:
//   - writes the report of every finished period that has trades and no report yet;
//   - for the first five days, brings the newest one up to date: trades can be logged late;
//   - emails the newest one, once, if that's switched on (trading_plan.report_email).
// Trades are only read. Anyone with the site's public key can call this, so what it does
// doesn't depend on the caller, and nothing private is in the answer.
//
// Email goes out through AgentMail, with the secrets market-signals already uses:
// AGENTMAIL_API_KEY, AGENTMAIL_INBOX and, optionally, APP_URL.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { limitsFor, parsePlanRules, hasPlanRules } from '../../../lib/planRules.ts'
import { RULES_CHECK } from '../../../lib/reports.ts'
import { periodSlug, periodsUpTo, rulesEmail, rulesReport, schedule, type LoggedTrade, type RulesReport } from './report.ts'

const APP_URL = Deno.env.get('APP_URL') ?? 'https://trading-journal-kappa-taupe.vercel.app'

interface Saved { slug: string; title: string; summary: string; body: string; emailed_at: string | null; email_tried_at: string | null }

const must = <T>(what: string, r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`)
  return r.data
}

// Every trade, 1,000 at a time: the most one request returns.
async function allTrades(supabase: SupabaseClient, userId: string): Promise<LoggedTrade[]> {
  const out: LoggedTrade[] = []
  for (;;) {
    const page = must('trades', await supabase.from('trades')
      .select('id, account_id, date, time, exit_time, symbol, side, created_at, entry_price, entry_qty, exit_qty, net_pnl, session')
      .eq('user_id', userId).order('date').order('time').order('id').range(out.length, out.length + 999)) as LoggedTrade[]
    out.push(...page)
    if (page.length < 1000) return out
  }
}

async function send(to: string, report: RulesReport): Promise<void> {
  const key = Deno.env.get('AGENTMAIL_API_KEY'), inbox = Deno.env.get('AGENTMAIL_INBOX')
  if (!key || !inbox) throw new Error('email is not set up (AGENTMAIL_API_KEY / AGENTMAIL_INBOX secrets)')
  const res = await fetch(`https://api.agentmail.to/v0/inboxes/${encodeURIComponent(inbox)}/messages/send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to: [to], ...rulesEmail(report, APP_URL), labels: ['rules-check'] }),
  })
  if (!res.ok) throw new Error(`AgentMail ${res.status}: ${(await res.text()).slice(0, 200)}`)
}

// Emails a report unless it already went out or was tried in the last half hour. The try is
// claimed first, on the value just read, so two calls at once can't both send it.
async function email(supabase: SupabaseClient, userId: string, report: RulesReport, saved: Saved | undefined, now: Date): Promise<string> {
  const tried = saved?.email_tried_at ?? null
  if (saved?.emailed_at) return 'already sent'
  if (tried && now.getTime() - Date.parse(tried) < 30 * 60_000) return 'just tried'
  const row = () => supabase.from('reports')
  const claim = row().update({ email_tried_at: now.toISOString() }).eq('user_id', userId).eq('slug', report.slug).is('emailed_at', null)
  const claimed = must('claim', await (tried ? claim.eq('email_tried_at', tried) : claim.is('email_tried_at', null)).select('slug'))
  if (!claimed?.length) return 'just tried'
  let error: string | null = null
  try {
    const { data, error: who } = await supabase.auth.admin.getUserById(userId)
    if (who || !data.user?.email) throw new Error(who?.message ?? 'the owner has no email address')
    await send(data.user.email, report)
  } catch (e) { error = (e instanceof Error ? e.message : String(e)).slice(0, 500) }
  const { error: unsaved } = await row().update({ emailed_at: error ? null : now.toISOString(), email_error: error }).eq('user_id', userId).eq('slug', report.slug)
  if (error || unsaved) console.error(`rules check ${report.slug}: ${error ?? unsaved?.message}`)
  return error ? 'failed' : 'sent'
}

Deno.serve(async () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default)
  const now = new Date(), { period, fresh, emailTime, today } = schedule(now)
  try {
    const owner = must('owner', await supabase.from('app_owner').select('owner_id').maybeSingle())?.owner_id as string | undefined
    if (!owner) return json({ status: 'nobody has signed in yet' })
    const saved = new Map((must('reports', await supabase.from('reports').select('slug, title, summary, body, emailed_at, email_tried_at')
      .eq('user_id', owner).eq('topic', RULES_CHECK)) as Saved[]).map(r => [r.slug, r]))
    const newest = periodSlug(period)
    if (saved.has(newest) && !fresh) return json({ status: 'nothing to do' })

    const [plan, accounts, trades] = await Promise.all([
      supabase.from('trading_plan').select('*').eq('user_id', owner).maybeSingle(),
      supabase.from('accounts').select('id, daily_loss_limit, max_contracts').eq('user_id', owner),
      allTrades(supabase, owner),
    ])
    const row = must('plan', plan) as Record<string, unknown> | null, rules = parsePlanRules(row)
    if (!hasPlanRules(rules)) return json({ status: 'no rules to check' })
    const setup = { rules, limits: limitsFor(must('accounts', accounts) ?? []), from: (row?.report_from as string | null) ?? rules.rules_from }

    const tally = { written: 0, updated: 0 }
    let latest: RulesReport | null = null
    for (const p of periodsUpTo(trades, period)) {
      const slug = periodSlug(p), old = saved.get(slug)
      if (old && slug !== newest) continue
      const report = rulesReport(trades, setup, p)
      if (!report) continue
      if (slug === newest) latest = report
      if (old && old.body === report.body && old.summary === report.summary) continue
      const fields = { ...report, tested_on: today, updated_at: now.toISOString() }
      must(slug, old
        ? await supabase.from('reports').update(fields).eq('user_id', owner).eq('slug', slug)
        : await supabase.from('reports').upsert({ user_id: owner, ...fields }, { onConflict: 'user_id,slug', ignoreDuplicates: true }))
      tally[old ? 'updated' : 'written']++
    }
    const mail = latest && emailTime && row?.report_email === true ? await email(supabase, owner, latest, saved.get(newest), now) : 'not now'
    return json({ status: 'done', ...tally, email: mail }, mail === 'failed' ? 502 : 200)
  } catch (e) {
    console.error(`rules check: ${e instanceof Error ? e.message : e}`)
    return json({ error: 'the rules check failed; the function’s log says why' }, 500)
  }
})
