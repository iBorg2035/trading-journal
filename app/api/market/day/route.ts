import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'

// One trading day of 1-minute bars (+ the previous trading day, for prior-day levels
// and context). Signed-in users only — market_days RLS also enforces that; the data
// sources don't allow republishing it.
export async function GET(request: NextRequest) {
  const day = request.nextUrl.searchParams.get('day') ?? ''
  const symbol = (request.nextUrl.searchParams.get('symbol') ?? 'MNQ').toUpperCase()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NextResponse.json({ error: 'bad day' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'not signed in' }, { status: 401 })

  const [{ data: cur, error }, { data: prev }] = await Promise.all([
    supabase.from('market_days').select('trading_day, source, bars').eq('symbol', symbol).eq('trading_day', day).maybeSingle(),
    supabase.from('market_days').select('trading_day, source, bars').eq('symbol', symbol).lt('trading_day', day)
      .order('trading_day', { ascending: false }).limit(1).maybeSingle(),
  ])
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!cur) return NextResponse.json({ error: `no ${symbol} data for ${day}` }, { status: 404 })

  // Past days never change once captured; let the browser keep them for a day.
  return NextResponse.json(
    { day, symbol, source: cur.source, bars: cur.bars, prevDay: prev?.trading_day ?? null, prev: prev?.bars ?? [] },
    { headers: { 'Cache-Control': 'private, max-age=86400' } },
  )
}
