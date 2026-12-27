import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { sessionUser } from '@/lib/supabase/sessionUser'
import { ownerOnly } from '@/lib/owner'
import { shiftDateISO } from '@/lib/risk'

// One trading day of 1-minute bars (+ the previous trading day, for prior-day levels
// and context). The owner only — market_days RLS also enforces that; the data
// sources don't allow republishing it.
export async function GET(request: NextRequest) {
  const day = request.nextUrl.searchParams.get('day') ?? ''
  const symbol = (request.nextUrl.searchParams.get('symbol') ?? 'MNQ').toUpperCase()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NextResponse.json({ error: 'bad day' }, { status: 400 })

  const supabase = await createClient()
  const user = await sessionUser(supabase)
  if (!user) return NextResponse.json({ error: 'not signed in' }, { status: 401 })
  const refused = await ownerOnly(supabase, user.id)
  if (refused) return refused

  const [{ data: cur, error }, { data: prev }] = await Promise.all([
    supabase.from('market_days').select('trading_day, source, bars').eq('symbol', symbol).eq('trading_day', day).maybeSingle(),
    supabase.from('market_days').select('trading_day, source, bars').eq('symbol', symbol).lt('trading_day', day)
      .order('trading_day', { ascending: false }).limit(1).maybeSingle(),
  ])
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!cur) return NextResponse.json({ error: `no ${symbol} data for ${day}` }, { status: 404 })

  // Only days well in the past are settled: the capture job re-fetches the last 5
  // calendar days each run (replacing a partial day with a fuller copy), and a
  // recent day's `prev` can be filled in later too. Cache settled days for a day,
  // recent ones only briefly. "Today" in ET (server runs in UTC); string compare on
  // ISO dates, UTC-safe arithmetic via shiftDateISO.
  const todayET = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const settled = day < shiftDateISO(todayET, -7)
  return NextResponse.json(
    { day, symbol, source: cur.source, bars: cur.bars, prevDay: prev?.trading_day ?? null, prev: prev?.bars ?? [] },
    { headers: { 'Cache-Control': settled ? 'private, max-age=86400' : 'private, max-age=300' } },
  )
}
