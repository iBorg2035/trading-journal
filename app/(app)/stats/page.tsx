import Header from '@/components/Header'
import { getTodaySignal } from '@/lib/session'
import { signalStatus } from '@/lib/marketSignals'
import StatsTabs from './StatsTabs'

// Market stats from Databento data: the stat hunt's findings (lib/findings) and the
// hourly opening-range stats (lib/marketStats). The only read is today's quiet-overnight
// check (shared across requests for 2 minutes), shown on its finding.
export default async function StatsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const [{ view }, signal] = await Promise.all([searchParams, getTodaySignal()])
  return (
    <>
      <Header title="Stats" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8 space-y-6">
        <StatsTabs initialView={view === 'ranges' ? 'ranges' : 'findings'} liveStatus={signalStatus(signal)} />
      </div>
    </>
  )
}
