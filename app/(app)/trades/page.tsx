import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import TradesClient from './TradesClient'

export default async function TradesPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const params = await searchParams

  const { data: trades } = await supabase
    .from('trades')
    .select('*')
    .eq('user_id', user!.id)
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .limit(5000)

  return (
    <>
      <Header title="Trades" />
      <div className="flex-1 overflow-y-auto p-8">
        {/* Key on the filter params: they seed useState once, so navigating between two
            /trades URLs (calendar day-link → sidebar "Trades") must remount the client
            or the stale date filter sticks while the URL says otherwise. */}
        <TradesClient key={`${params.from ?? ''}|${params.to ?? ''}`} trades={trades ?? []} initialFrom={params.from ?? ''} initialTo={params.to ?? ''} />
      </div>
    </>
  )
}
