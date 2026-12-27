import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { sessionUser } from '@/lib/supabase/sessionUser'
import { ownerOnly } from '@/lib/owner'
import { orbView, RANGE_START, SESSION_END, type Bar, type OrbTable } from '@/lib/orbLive'
import { etDate, etToUtc } from '@/supabase/functions/market-signals/signal'
import { yahooBars } from '@/lib/yahooBars'
import table from '@/lib/data/mnqOrbLive.json'

// The Dashboard's live 9-10am range panel (components/OrbLivePanel.tsx). Today's MNQ
// 1-minute bars come from Yahoo (about 10 minutes behind, the same feed the market-signals
// function uses); the odds from lib/orbLive.ts. The owner only.
export async function GET() {
  const supabase = await createClient()
  const user = await sessionUser(supabase)
  if (!user) return NextResponse.json({ error: 'not signed in' }, { status: 401 })
  const refused = await ownerOnly(supabase, user.id)
  if (refused) return refused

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
