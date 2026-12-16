import { cookies } from 'next/headers'
import Link from 'next/link'
import { MoonStar } from 'lucide-react'
import { etCalendarDate } from '@/lib/risk'
import { bannerLines, etMinutesNow, showSignalBanner, signalSignature, SIGNAL_COOKIE, type TodaySignal } from '@/lib/marketSignals'
import DismissAlertButton from './DismissAlertButton'

// "Quiet overnight: a smaller day is likely" — today's market signal
// (supabase/functions/market-signals), from ~9:40 ET until the 16:00 close. Server
// component; dismissing hides it for the rest of the day.
export default async function MarketSignalAlert({ signal }: { signal: TodaySignal | null }) {
  if (!showSignalBanner(signal, etCalendarDate(), etMinutesNow())) return null
  const sig = signalSignature(signal)
  if ((await cookies()).get(SIGNAL_COOKIE)?.value === sig) return null
  const { headline, summary, advice } = bannerLines(signal)

  return (
    <div className="shrink-0 px-4 pt-4 lg:px-8">
      <div className="flex items-start gap-3 rounded-lg px-4 py-2.5 text-sm"
        style={{ background: 'rgba(167,139,250,0.10)', border: '1px solid #a78bfa' }}>
        <MoonStar size={16} style={{ color: '#a78bfa' }} className="shrink-0 mt-0.5" />
        <div className="flex-1 space-y-0.5" style={{ color: 'var(--text)' }}>
          <p className="font-medium">{headline}</p>
          <p>{summary}</p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {advice} Email alerts: <Link href="/settings" className="underline">Settings</Link>.
          </p>
        </div>
        <DismissAlertButton cookie={SIGNAL_COOKIE} value={sig} />
      </div>
    </div>
  )
}
