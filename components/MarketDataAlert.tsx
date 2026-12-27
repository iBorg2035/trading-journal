import type { MarketCapture } from '@/lib/marketCapture'

// Warns when the daily market-data capture (Supabase function capture-market-data,
// scheduled weekdays after the close) hasn't succeeded recently. Yahoo only keeps
// 30 days of 1-minute bars, so a silent failure would permanently lose replay data.
const STALE_HOURS = 100 // > a weekend (Fri evening run -> Mon evening run is ~72h)

export default async function MarketDataAlert({ status }: { status: Promise<MarketCapture | null> }) {
  const capture = await status
  if (!capture) return null // unread isn't the same as "hasn't run"
  const { ok: last, failed } = capture
  const hoursSince = last ? (new Date().getTime() - new Date(last.ran_at).getTime()) / 3600000 : Infinity
  const failedSince = failed && (!last || failed.ran_at > last.ran_at)
  if (hoursSince < STALE_HOURS && !failedSince) return null

  const when = last ? new Date(last.ran_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'never'
  return (
    <div className="shrink-0 px-4 lg:px-8 pt-4">
      <div className="rounded-lg px-4 py-2.5 text-sm" style={{ background: 'color-mix(in srgb, var(--yellow) 10%, transparent)', border: '1px solid var(--yellow)' }}>
        Market data capture for Replay hasn&apos;t succeeded since <strong>{when}</strong>
        {failedSince && failed.detail ? <> (last error: {failed.detail.slice(0, 140)})</> : null}.
        Yahoo keeps only 30 days of 1-minute bars — fix it before those days are lost.
      </div>
    </div>
  )
}
