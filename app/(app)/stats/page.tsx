import Header from '@/components/Header'
import { getTodaySignals, ownerPage } from '@/lib/session'
import { setupStatuses, signalsSummary } from '@/lib/marketSignals'
import StatsTabs from './StatsTabs'

// Market stats from Databento data: the stat hunt's findings (lib/findings) and the
// hourly opening-range stats (lib/marketStats). The only read is today's market-signal
// checks (shared across requests for 2 minutes), shown on the live findings.
export default async function StatsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  await ownerPage()
  const [{ view }, signals] = await Promise.all([searchParams, getTodaySignals()])
  return (
    <>
      <Header title="Stats" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8 space-y-6">
        <StatsTabs initialView={view === 'ranges' ? 'ranges' : 'findings'} live={{ summary: signalsSummary(signals), statuses: setupStatuses(signals) }} />
      </div>
    </>
  )
}
