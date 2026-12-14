import type { SupabaseClient } from '@supabase/supabase-js'
import { sharedCache } from '@/lib/sharedCache'

// Warns when the daily market-data capture (Supabase function capture-market-data,
// scheduled weekdays after the close) hasn't succeeded recently. Yahoo only keeps
// 30 days of 1-minute bars, so a silent failure would permanently lose replay data.
const STALE_HOURS = 100 // > a weekend (Fri evening run -> Mon evening run is ~72h)

// Exported so the layout can START this lookup alongside its account/risk loads and
// hand the promise in, instead of it only beginning once the layout has rendered.
// The two queries are independent, so they run in parallel too.
// The log is the same for every signed-in user and gets one row a weekday, so the
// result is shared by every request this server instance handles for 10 minutes
// (lib/sharedCache) — failed reads aren't kept.
export const loadMarketCapture = sharedCache(10 * 60_000, (supabase: SupabaseClient) => Promise.all([
  supabase.from('market_capture_log').select('ran_at, status, detail')
    .in('status', ['ok', 'partial']).order('ran_at', { ascending: false }).limit(1),
  supabase.from('market_capture_log').select('ran_at, status, detail')
    .eq('status', 'error').order('ran_at', { ascending: false }).limit(1),
]), ([ok, failed]) => !ok.error && !failed.error)

export default async function MarketDataAlert({ status }: { status: ReturnType<typeof loadMarketCapture> }) {
  const [{ data }, { data: latestFail }] = await status
  const last = data?.[0]
  const hoursSince = last ? (new Date().getTime() - new Date(last.ran_at).getTime()) / 3600000 : Infinity
  const failedSince = latestFail?.[0] && (!last || latestFail[0].ran_at > last.ran_at)
  if (hoursSince < STALE_HOURS && !failedSince) return null

  const when = last ? new Date(last.ran_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'never'
  return (
    <div className="shrink-0 px-4 lg:px-8 pt-4">
      <div className="rounded-lg px-4 py-2.5 text-sm" style={{ background: 'rgba(250,204,21,0.10)', border: '1px solid #facc15' }}>
        Market data capture for Replay hasn&apos;t succeeded since <strong>{when}</strong>
        {failedSince && latestFail?.[0]?.detail ? <> (last error: {latestFail[0].detail.slice(0, 140)})</> : null}.
        Yahoo keeps only 30 days of 1-minute bars — fix it before those days are lost.
      </div>
    </div>
  )
}
