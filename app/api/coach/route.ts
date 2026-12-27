import Anthropic from '@anthropic-ai/sdk'
import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { sessionUser } from '@/lib/supabase/sessionUser'
import { accountContext, accountMatch, isCombined } from '@/lib/accounts'
import { loadPlanRules, limitsFor, checkRules, summarizeBreaks, describeRules } from '@/lib/planRules'
import { loadMarketCalendarShared } from '@/lib/marketCalendarLoad'
import { statsTrades } from '@/lib/splitFills'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { shiftDateISO } from '@/lib/risk'
import { parseCoachRange, buildCoachInput, inTradingRange, MIN_COACH_TRADES } from '@/lib/coachInput'
import { claudeProblem, coachKey, COACH_MODEL } from '@/lib/aiKey'
import { readOwner } from '@/lib/owner'
import type { InsightTrade } from '@/lib/insights'

// "Ask AI coach": Claude writes the insight of the week from the AGGREGATED stats of
// the signed-in user's own trades (lib/coachInput) — the stats are computed here from
// the database, never taken from the request, so this can't be used as a general
// proxy for the API key. Each person pays with their own key (Settings); the owner can
// use the site's instead: ANTHROPIC_API_KEY (Vercel env vars / .env.local).
export const maxDuration = 60

const SYSTEM = `You are a trading performance coach reviewing a futures day trader's journal for one period. You receive aggregated statistics for the period (and usually the period before it), plus findings already computed from the trades.

Write the trader's insight for this period:
- the single most important pattern to act on next, and why, citing numbers from the data;
- one concrete, testable rule to follow next period;
- one thing that worked and is worth repeating.

When planRuleBreaks is present, it counts the trades that broke the trader's own rules and what those trades netted.

Use only numbers that appear in the data, and never invent trades or figures. If the sample is too small to conclude anything, say so plainly instead. Plain text in short paragraphs, at most 120 words, no headings, lists or tables.`

// Base columns exist everywhere; review and rating columns come from later migrations.
const BASE = 'date, time, exit_time, net_pnl, gross_pnl, fees, side, symbol, session, playbook, emotion, account_id, entry_price, entry_qty, exit_qty, created_at'

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const user = await sessionUser(supabase)
  if (!user) return NextResponse.json({ error: 'not_signed_in' }, { status: 401 })
  const key = await coachKey(supabase, user.id, () => readOwner(supabase))
  if ('error' in key) return NextResponse.json({ error: key.error }, { status: { no_key: 409, key_unreadable: 409, not_configured: 503, load_failed: 500 }[key.error] })

  const range = parseCoachRange(await request.json().catch(() => null))
  if (!range) return NextResponse.json({ error: 'bad_range' }, { status: 400 })

  // Same account view as the page the button is on (sidebar cookie).
  const { selection, accounts } = await accountContext(supabase, user.id)
  const planP = loadPlanRules(supabase, user.id) // the trader's rules (Trading Plan); errors → none
  const calendarP = loadMarketCalendarShared(supabase)   // news days; falls back to the hand-entered list
  const first = range.prevFrom ?? range.from
  // Newest 5,000 in range (like Analytics); one day early for the Sunday-evening
  // session, which belongs to Monday's trading day.
  const load = (cols: string) => fetchAll((from, to) => supabase
    .from('trades')
    .select(cols)
    .eq('user_id', user.id).match(accountMatch(selection))
    .not('net_pnl', 'is', null)
    .gte('date', shiftDateISO(first, -1))
    .lte('date', range.to)
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, to), 5000)
  let res = await load(`${BASE}, mistakes, followed_plan, rating`)
  if (res.error && /rating/.test(res.error.message)) res = await load(`${BASE}, mistakes, followed_plan`)
  if (res.error && /mistakes|followed_plan/.test(res.error.message)) res = await load(BASE)
  if (res.error) return NextResponse.json({ error: 'load_failed' }, { status: 500 })

  // A select built from a variable string can't be typed by supabase-js.
  const rows = ((res.data ?? []) as unknown as (InsightTrade & { entry_price: number; entry_qty: number | null; exit_qty: number | null })[]).reverse()
  const all = statsTrades(rows, selection)
  const trades = inTradingRange(all, range.from, range.to)
  if (trades.length < MIN_COACH_TRADES) return NextResponse.json({ text: null, reason: 'not_enough_trades' })
  const prev = range.prevFrom && range.prevTo ? inTradingRange(all, range.prevFrom, range.prevTo) : null
  // Rule breaks: checked over every loaded day (whole days), counted in the range.
  const plan = await planP
  const limits = limitsFor(isCombined(selection) ? accounts : accounts.filter(a => a.id === selection))
  const checking = describeRules(plan.rules, limits)
  const ruleBreaks = checking.length ? { checking, summary: summarizeBreaks(trades, checkRules(all, plan.rules, limits)) } : null
  const { calendar } = await calendarP
  const input = buildCoachInput(trades, prev, range, { calendar, ruleBreaks })

  const client = new Anthropic({ apiKey: key.apiKey, maxRetries: 1, timeout: 55_000 })
  try {
    const response = await client.beta.messages.create({
      model: COACH_MODEL,
      max_tokens: 8000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      // Server-side fallback: if a safety classifier declines, the API re-runs the
      // request on Anthropic's recommended fallback model inside the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{
        role: 'user',
        content: `Period: ${range.from} to ${range.to} (trading days, US Eastern).\n\nStats (JSON):\n${JSON.stringify(input)}`,
      }],
    })
    if (response.stop_reason === 'refusal') return NextResponse.json({ text: null, reason: 'refused' })
    const text = response.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
    if (!text) return NextResponse.json({ error: 'empty' }, { status: 502 })
    return NextResponse.json({ text })
  } catch (e) {
    const problem = claudeProblem(e)
    return NextResponse.json({ ...problem, own: key.own }, { status: problem.error === 'rate_limited' ? 429 : problem.error === 'failed' ? 500 : 502 })
  }
}
