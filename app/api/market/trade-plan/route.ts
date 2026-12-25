import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { sessionUser } from '@/lib/supabase/sessionUser'
import { yahooBars } from '@/lib/yahooBars'
import { isTradingDay, nextTradingDay, pastTrades, planView, prevTradingDay, type Bar, type PlanDay, type PlanView } from '@/lib/tradePlan'
import { dayDetail } from '@/supabase/functions/market-signals/setups'
import { readLimits } from '@/supabase/functions/market-signals/planRisk'
import { addDays, etDate, etMinutes, etToUtc } from '@/supabase/functions/market-signals/signal'

// The Dashboard's trade plan (components/TradePlanPanel.tsx, lib/tradePlan.ts). Past days come from
// market_days (saved each evening), today's bars from Yahoo, about 10 minutes behind. Signed-in
// users only. If Yahoo fails the plan still comes back, without today's prices.
const SHOW_DAYS = 20 // how many past days the results list covers
const LOAD_DAYS = SHOW_DAYS + 21

const secs = (day: string, h: number, m = 0) => etToUtc(day, h, m).getTime() / 1000

interface History { days: PlanDay[]; past: PlanView['past'] }
// The days before `day` don't change once saved, and are the same for every user: load them once per
// server instance and day (about 3 MB). Incomplete or failed loads aren't kept.
let cached: { day: string; value: Promise<History> } | null = null

async function loadHistory(supabase: SupabaseClient, day: string): Promise<History> {
  const step = 14
  const pages = await Promise.all(Array.from({ length: Math.ceil(LOAD_DAYS / step) }, (_, i) => supabase.from('market_days')
    .select('trading_day, bars').eq('symbol', 'MNQ').lt('trading_day', day)
    .order('trading_day', { ascending: false }).range(i * step, Math.min((i + 1) * step, LOAD_DAYS) - 1)))
  const failed = pages.find(p => p.error)
  if (failed) throw new Error(`stored prices: ${failed.error!.message}`)
  const days = pages.flatMap(p => (p.data ?? []).map(r => ({ day: r.trading_day as string, bars: r.bars as Bar[] })))
  // The evening capture may not have run yet, or may have failed.
  const prev = prevTradingDay(day)
  if (!days.some(d => d.day === prev)) {
    const bars = await yahooBars(secs(addDays(prev, -1), 18), secs(prev, 17)).catch(() => [] as Bar[])
    if (bars.length) days.push({ day: prev, bars })
  }
  return { days: days.map(d => dayDetail(d.day, d.bars)), past: pastTrades(days, SHOW_DAYS) }
}

async function history(supabase: SupabaseClient, day: string): Promise<History> {
  if (cached?.day !== day) cached = { day, value: loadHistory(supabase, day) }
  const mine = cached
  const drop = () => { if (cached === mine) cached = null }
  try {
    const h = await mine.value
    if (!h.days.some(d => d.day === prevTradingDay(day))) drop()
    return h
  } catch (e) { drop(); throw e }
}

export async function GET() {
  const supabase = await createClient()
  const user = await sessionUser(supabase)
  if (!user) return NextResponse.json({ error: 'not signed in' }, { status: 401 })

  const nowD = new Date()
  const now = Math.floor(nowD.getTime() / 1000)
  const date = etDate(nowD)
  // Today until 18:00 ET, then the next trading day (whose overnight has just begun).
  const today = isTradingDay(date) && etMinutes(nowD) < 18 * 60
  const day = today ? date : nextTradingDay(date)

  const from = secs(addDays(day, -1), 18), to = Math.min(now, secs(day, 16))
  let feedError: string | null = null
  const [hist, bars, limits] = await Promise.all([
    history(supabase, day).catch((e: unknown) => (e instanceof Error ? e.message : String(e))),
    to > from ? yahooBars(from, to).catch((e: unknown) => { feedError = e instanceof Error ? e.message : String(e); return [] as Bar[] }) : [],
    readLimits(supabase, user.id, day), // this user's own, so never in the shared cache
  ])
  if (typeof hist === 'string') return NextResponse.json({ error: hist }, { status: 502 })
  const final = now >= secs(day, 16, 15)
  return NextResponse.json({ ...planView(day, today, bars, final, hist.days, hist.past), feedError, limits }, { headers: { 'Cache-Control': 'private, max-age=30' } })
}
