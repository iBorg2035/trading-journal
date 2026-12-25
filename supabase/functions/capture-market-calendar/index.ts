// Keeps the journal's market calendar filled (table market_events): this week's
// high-impact US releases from ForexFactory's calendar export, and FOMC meeting
// dates from the Fed. Called twice a day by pg_cron
// (supabase/migrations/20261202100000_market_calendar.sql). Each source is replaced
// only for the dates it covered (public.replace_market_events), so history stays.
//
// Throttled to one run per 30 minutes so a stray caller can't hammer the sources.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { FOREXFACTORY_URL, FED_FOMC_URL, parseForexFactory, parseFomcCalendar, type FeedResult } from './feed.ts'

const HEADERS = { 'User-Agent': 'trading-journal-calendar/1.0 (personal journal; twice daily)', Accept: '*/*' }

Deno.serve(async () => {
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default)
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const log = (source: string, status: 'error' | 'throttled', detail: string) =>
    supabase.from('market_calendar_syncs').insert({ source, status, detail: detail.slice(0, 500) })

  // Real runs only: not throttled calls, nor the migration's hand-entered 'static' row.
  const { data: last } = await supabase.from('market_calendar_syncs').select('ran_at')
    .in('source', ['forexfactory', 'fed']).neq('status', 'throttled').order('ran_at', { ascending: false }).limit(1)
  if (last?.[0] && Date.now() - new Date(last[0].ran_at).getTime() < 30 * 60 * 1000) {
    await log('all', 'throttled', 'ran less than 30 minutes ago')
    return json({ status: 'throttled' }, 429)
  }

  const results: Record<string, unknown> = {}
  const sync = async (source: 'forexfactory' | 'fed', load: () => Promise<FeedResult>) => {
    try {
      const feed = await load()
      const { data, error } = await supabase.rpc('replace_market_events', {
        p_source: source, p_from: feed.from, p_to: feed.to, p_events: feed.events,
      })
      if (error) throw new Error(error.message)
      results[source] = { status: 'ok', from: feed.from, to: feed.to, events: data }
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      await log(source, 'error', detail)
      results[source] = { status: 'error', detail }
    }
  }

  await sync('forexfactory', async () => {
    const res = await fetch(FOREXFACTORY_URL, { headers: HEADERS })
    if (!res.ok) throw new Error(`ForexFactory ${res.status}`)
    return parseForexFactory(await res.json())
  })
  await sync('fed', async () => {
    const res = await fetch(FED_FOMC_URL, { headers: HEADERS })
    if (!res.ok) throw new Error(`Fed calendar ${res.status}`)
    return parseFomcCalendar(await res.text())
  })

  const ok = Object.values(results).filter(r => (r as { status: string }).status === 'ok').length
  return json({ status: ok === 2 ? 'ok' : ok ? 'partial' : 'error', ...results }, ok ? 200 : 502)
})
