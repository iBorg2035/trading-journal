import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { sessionUser } from '@/lib/supabase/sessionUser'
import { orbView, RANGE_START, SESSION_END, type Bar, type OrbTable } from '@/lib/orbLive'
import { etDate, etToUtc } from '@/supabase/functions/market-signals/signal'
import table from '@/lib/data/mnqOrbLive.json'

// The Dashboard's live 9-10am range panel (components/OrbLivePanel.tsx). Today's MNQ
// 1-minute bars come from Yahoo (about 10 minutes behind, the same feed the market-signals
// function uses); the odds from lib/orbLive.ts. Signed-in users only.
const TICKER = 'MNQ=F'

async function yahooBars(from: number, to: number): Promise<Bar[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(TICKER)}` +
    `?interval=1m&period1=${from}&period2=${to}`
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, cache: 'no-store' })
  if (!res.ok) throw new Error(`Yahoo ${res.status}`)
  const r = (await res.json())?.chart?.result?.[0]
  const ts: number[] = r?.timestamp ?? []
  const q = r?.indicators?.quote?.[0] ?? {}
  const bars = new Map<number, Bar>()
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i]
    if (o == null || h == null || l == null || c == null) continue
    const t = Math.floor(ts[i] / 60) * 60
    if (t < from || t >= to || bars.has(t)) continue
    bars.set(t, [t, o, h, l, c, q.volume?.[i] ?? 0])
  }
  return [...bars.values()].sort((a, b) => a[0] - b[0])
}

export async function GET() {
  const supabase = await createClient()
  const user = await sessionUser(supabase)
  if (!user) return NextResponse.json({ error: 'not signed in' }, { status: 401 })

  const nowD = new Date()
  const now = Math.floor(nowD.getTime() / 1000)
  const day = etDate(nowD)
  const from = etToUtc(day, RANGE_START / 60, 0).getTime() / 1000
  const to = Math.min(now, etToUtc(day, SESSION_END / 60, 0).getTime() / 1000)
  let bars: Bar[] = []
  try {
    if (to > from) bars = await yahooBars(from, to)
  } catch (e) {
    return NextResponse.json({ error: `market data unavailable (${e instanceof Error ? e.message : String(e)})` }, { status: 502 })
  }
  return NextResponse.json(orbView(bars, day, now, table as OrbTable), { headers: { 'Cache-Control': 'private, max-age=30' } })
}
