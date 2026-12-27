import { cookies } from 'next/headers'
import Link from 'next/link'
import { Radio } from 'lucide-react'
import { etCalendarDate } from '@/lib/risk'
import { bannerLines, bannerSignals, etMinutesNow, signalSignature, SIGNAL_COOKIE, type TodaySignal } from '@/lib/marketSignals'
import DismissAlertButton from './DismissAlertButton'

// Today's market signals (supabase/functions/market-signals): every stat-hunt setup
// that fired this morning, from when it fired until the 16:00 close. Server component;
// dismissing hides it until something else fires that day.
export default async function MarketSignalAlert({ signals }: { signals: TodaySignal[] }) {
  const fired = bannerSignals(signals, etCalendarDate(), etMinutesNow())
  if (!fired.length) return null
  const sig = signalSignature(fired)
  if ((await cookies()).get(SIGNAL_COOKIE)?.value === sig) return null

  return (
    <div className="shrink-0 px-4 pt-4 lg:px-8">
      <div className="flex items-start gap-3 rounded-lg px-4 py-2.5 text-sm"
        style={{ background: 'color-mix(in srgb, var(--purple) 10%, transparent)', border: '1px solid var(--purple)' }}>
        <Radio size={16} style={{ color: 'var(--purple)' }} className="shrink-0 mt-0.5" />
        <div className="flex-1 space-y-2" style={{ color: 'var(--text)' }}>
          {fired.map(s => {
            const { headline, summary, advice } = bannerLines(s)
            return (
              <div key={s.signal} className="space-y-0.5">
                <p className="font-medium">{headline}</p>
                <p>{summary}</p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{advice}</p>
              </div>
            )
          })}
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            From the stat hunt&apos;s hits (<Link href="/stats" className="underline">Stats</Link>). Email alerts: <Link href="/settings" className="underline">Settings</Link>.
          </p>
        </div>
        <DismissAlertButton cookie={SIGNAL_COOKIE} value={sig} />
      </div>
    </div>
  )
}
