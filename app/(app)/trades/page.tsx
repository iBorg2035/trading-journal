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
    .limit(5000)

  return (
    <>
      <Header title="Trades" />
      <div className="flex-1 overflow-y-auto p-8">
        <TradesClient trades={trades ?? []} initialFrom={params.from ?? ''} initialTo={params.to ?? ''} />
      </div>
    </>
  )
}
