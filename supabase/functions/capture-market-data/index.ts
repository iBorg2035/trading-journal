// Daily capture of free 1-minute MNQ bars (Yahoo Finance MNQ=F) into market_days.
//
// Yahoo keeps only the last 30 days of 1-minute bars, so this runs every weekday
// evening (pg_cron, after the 17:00 ET close) and saves the last few trading days;
// anything not saved within 30 days is gone for good. Days already stored from
// Databento (paid, exact front month) are never overwritten.
//
// Query params: ?days=N (lookback in calendar days, 1-30, default 5).
// Throttled to one run per 30 minutes so a stray caller can't hammer Yahoo.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

const SYMBOL = 'MNQ'
const TICKER = 'MNQ=F'
const TZ = 'America/New_York'

// Offset of America/New_York from UTC at instant `d`, in milliseconds (e.g. -4h in EDT).
function etOffsetMs(d: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(d).map(p => [p.type, p.value]),
  )
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second)
  return asUtc - d.getTime()
}

// Wall-clock time in New York -> the UTC instant.
function etToUtc(ymd: string, hh: number, mm: number): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d, hh, mm)
  let utc = guess - etOffsetMs(new Date(guess))
  utc = guess - etOffsetMs(new Date(utc)) // second pass settles DST edges
  return new Date(utc)
}

function etDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d) // YYYY-MM-DD
}

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

type Bar = [number, number, number, number, number, number] // [t, o, h, l, c, v]

// One CME trading day D = 18:00 ET on D-1 .. 17:00 ET on D. Requested one day at a
// time: Yahoo drops bars from long multi-day windows.
async function fetchTradingDay(day: string): Promise<Bar[]> {
  const from = etToUtc(addDays(day, -1), 18, 0)
  const to = etToUtc(day, 17, 0)
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(TICKER)}` +
    `?interval=1m&period1=${Math.floor(from.getTime() / 1000)}&period2=${Math.floor(to.getTime() / 1000)}`
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
  if (!res.ok) throw new Error(`Yahoo ${res.status} for ${day}`)
  const r = (await res.json())?.chart?.result?.[0]
  const ts: number[] = r?.timestamp ?? []
  const q = r?.indicators?.quote?.[0] ?? {}
  const bars = new Map<number, Bar>()
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i]
    if (o == null || h == null || l == null || c == null) continue // Yahoo returns null bars (e.g. 23:59-00:08 ET)
    const t = Math.floor(ts[i] / 60) * 60 // "16:59:59"-style partial stamps -> the minute
    if (t * 1000 < from.getTime() || t * 1000 >= to.getTime() || bars.has(t)) continue
    bars.set(t, [t, o, h, l, c, q.volume?.[i] ?? 0])
  }
  return [...bars.values()].sort((a, b) => a[0] - b[0])
}

Deno.serve(async (req: Request) => {
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default)
  const params = new URL(req.url).searchParams
  const lookback = Math.min(30, Math.max(1, Number(params.get('days') ?? 5) || 5))
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

  const { data: last } = await supabase.from('market_capture_log').select('ran_at, status')
    .eq('symbol', SYMBOL).neq('status', 'throttled').order('ran_at', { ascending: false }).limit(1)
  if (last?.[0] && Date.now() - new Date(last[0].ran_at).getTime() < 30 * 60 * 1000) {
    await supabase.from('market_capture_log').insert({ symbol: SYMBOL, status: 'throttled', detail: 'ran less than 30 minutes ago' })
    return json({ status: 'throttled' }, 429)
  }

  // Trading days are labelled Mon-Fri (Sunday evening belongs to Monday). Don't
  // touch today's session until it has closed at 17:00 ET.
  const now = new Date()
  const todayEt = etDate(now)
  const days: string[] = []
  for (let i = lookback; i >= 0; i--) {
    const d = addDays(todayEt, -i)
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay()
    if (dow === 0 || dow === 6) continue
    if (d === todayEt && now < etToUtc(d, 17, 5)) continue
    days.push(d)
  }

  const { data: existing } = await supabase.from('market_days').select('trading_day, source, bar_count')
    .eq('symbol', SYMBOL).in('trading_day', days)
  const have = new Map((existing ?? []).map(r => [r.trading_day as string, r]))

  let saved = 0, bars = 0
  const notes: string[] = []
  for (const day of days) {
    if (have.get(day)?.source === 'databento') continue // exact paid data wins
    try {
      const b = await fetchTradingDay(day)
      if (b.length === 0) { notes.push(`${day}: no bars (holiday?)`); continue }
      // Never replace a fuller copy with a thinner one (e.g. Yahoo already trimming the day).
      if ((have.get(day)?.bar_count ?? 0) > b.length) { notes.push(`${day}: kept existing ${have.get(day)!.bar_count} bars`); continue }
      const { error } = await supabase.from('market_days').upsert({
        symbol: SYMBOL, trading_day: day, source: 'yahoo', bars: b, bar_count: b.length, updated_at: new Date().toISOString(),
      })
      if (error) throw new Error(error.message)
      saved++; bars += b.length
    } catch (e) {
      notes.push(`${day}: ${e instanceof Error ? e.message : String(e)}`)
    }
    await new Promise(r => setTimeout(r, 400))
  }

  const failed = notes.filter(n => !n.includes('holiday') && !n.includes('kept existing')).length
  const status = failed === 0 ? 'ok' : saved > 0 ? 'partial' : 'error'
  await supabase.from('market_capture_log').insert({
    symbol: SYMBOL, days_checked: days.length, days_saved: saved, bars_saved: bars, status, detail: notes.join('; ') || null,
  })
  return json({ status, days_checked: days.length, days_saved: saved, bars_saved: bars, notes })
})
