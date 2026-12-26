import { unstable_cache } from 'next/cache'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { sessionUser } from '@/lib/supabase/sessionUser'
import { ownerOnly } from '@/lib/owner'
import { yahooBars } from '@/lib/yahooBars'
import { isTradingDay, nextTradingDay, planView, prevTradingDay, type Bar } from '@/lib/tradePlan'
import { addDay, historyOf, LOAD_DAYS, type DayBars, type History } from '@/lib/planHistory'
import { addDays, etDate, etMinutes, etToUtc } from '@/supabase/functions/market-signals/signal'

// The Dashboard's trade plan (components/TradePlanPanel.tsx, lib/tradePlan.ts). Past days come from
// market_days (saved each evening), today's bars from Yahoo, about 10 minutes behind. The
// owner only. If Yahoo fails the plan still comes back, without today's prices. The card asks again
// every minute, so nothing here is read from the database each time.
const secs = (day: string, h: number, m = 0) => etToUtc(day, h, m).getTime() / 1000

const STEP = 14 // stored days per read: each is about 70 KB
const stored = (supabase: SupabaseClient) => supabase.from('market_days').select('trading_day, bars').eq('symbol', 'MNQ')
const toDays = (reads: { data: { trading_day: unknown; bars: unknown }[] | null; error: { message: string } | null }[]): DayBars[] => {
  const failed = reads.find(r => r.error)
  if (failed) throw new Error(`stored prices: ${failed.error!.message}`)
  return reads.flatMap(r => (r.data ?? []).map(d => ({ day: d.trading_day as string, bars: d.bars as Bar[] })))
}

const hasLast = (days: { day: string }[], day: string) => days.some(d => d.day === prevTradingDay(day))
// The evening capture may not have run yet, or may have failed: take the last session from the feed.
async function withLast(days: DayBars[], day: string): Promise<DayBars[]> {
  if (hasLast(days, day)) return days
  const prev = prevTradingDay(day)
  const bars = await yahooBars(secs(addDays(prev, -1), 18), secs(prev, 17)).catch(() => [] as Bar[])
  return bars.length ? [...days, { day: prev, bars }] : days
}

// All the saved days before `day`, about 3 MB.
async function savedDays(supabase: SupabaseClient, day: string): Promise<DayBars[]> {
  return toDays(await Promise.all(Array.from({ length: Math.ceil(LOAD_DAYS / STEP) }, (_, i) => stored(supabase).lt('trading_day', day)
    .order('trading_day', { ascending: false }).range(i * STEP, Math.min((i + 1) * STEP, LOAD_DAYS) - 1))))
}

class NotSavedYet extends Error { constructor(readonly days: DayBars[]) { super('the last session isn’t saved yet') } }

// The finished work, kept in Vercel's data cache: it outlives this server, which goes to sleep
// after a few quiet minutes. After 12 hours the kept copy is still used, and replaced in the
// background. Each deployment starts its own, in case the rules changed.
const kept = (supabase: SupabaseClient, day: string): Promise<History> => unstable_cache(async () => {
  const days = await savedDays(supabase, day)
  if (!hasLast(days, day)) throw new NotSavedYet(days) // so that it isn't kept
  return historyOf(days)
}, ['trade-plan-history', process.env.VERCEL_DEPLOYMENT_ID ?? ''], { revalidate: 12 * 3600 })()

// The kept copy, plus the days since it was made: usually one small read, on the first look each day.
async function upToDate(supabase: SupabaseClient, day: string): Promise<History> {
  const startOver = async (days: DayBars[]) => historyOf(await withLast(days, day))
  let h: History
  try { h = await kept(supabase, day) } catch (e) { if (e instanceof NotSavedYet) return startOver(e.days); throw e }
  if (hasLast(h.days, day)) return h
  const since = toDays([await stored(supabase).gt('trading_day', h.days.at(-1)!.day).lt('trading_day', day).order('trading_day').range(0, STEP - 1)])
  return since.length === STEP ? startOver(await savedDays(supabase, day)) : (await withLast(since, day)).reduce(addDay, h)
}

// Held by this server for the day, so the minute-by-minute requests don't even ask the cache.
let cached: { day: string; value: Promise<History> } | null = null
async function history(supabase: SupabaseClient, day: string): Promise<History> {
  if (cached?.day !== day) cached = { day, value: upToDate(supabase, day) }
  const mine = cached
  const drop = () => { if (cached === mine) cached = null }
  try {
    const h = await mine.value
    if (!hasLast(h.days, day)) drop()
    return h
  } catch (e) { drop(); throw e }
}

export async function GET() {
  const supabase = await createClient()
  const user = await sessionUser(supabase)
  if (!user) return NextResponse.json({ error: 'not signed in' }, { status: 401 })
  const refused = await ownerOnly(supabase, user.id)
  if (refused) return refused

  const nowD = new Date()
  const now = Math.floor(nowD.getTime() / 1000)
  const date = etDate(nowD)
  // Today until 18:00 ET, then the next trading day (whose overnight has just begun).
  const today = isTradingDay(date) && etMinutes(nowD) < 18 * 60
  const day = today ? date : nextTradingDay(date)

  const from = secs(addDays(day, -1), 18), to = Math.min(now, secs(day, 16))
  let feedError: string | null = null
  const [hist, bars] = await Promise.all([
    history(supabase, day).catch((e: unknown) => (e instanceof Error ? e.message : String(e))),
    to > from ? yahooBars(from, to).catch((e: unknown) => { feedError = e instanceof Error ? e.message : String(e); return [] as Bar[] }) : [],
  ])
  if (typeof hist === 'string') return NextResponse.json({ error: hist }, { status: 502 })
  const final = now >= secs(day, 16, 15)
  return NextResponse.json({ ...planView(day, today, bars, final, hist.days, hist.past), feedError }, { headers: { 'Cache-Control': 'private, max-age=30' } })
}
