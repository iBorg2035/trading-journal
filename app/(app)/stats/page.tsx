import Header from '@/components/Header'
import StatsClient from './StatsClient'

// Market stats from Databento data (lib/marketStats). Static: no Supabase reads.
export default function StatsPage() {
  return (
    <>
      <Header title="Stats" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8 space-y-6">
        <StatsClient />
      </div>
    </>
  )
}
