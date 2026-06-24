import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import DashboardClient from './DashboardClient'

export default async function DashboardPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: trades } = await supabase
    .from('trades')
    .select('date, symbol, asset_type, side, net_pnl, gross_pnl, fees, id, entry_price, stop_loss, exit_qty, point_value')
    .eq('user_id', user!.id)
    .order('date', { ascending: false })
    .limit(5000)

  return (
    <>
      <Header title="Dashboard" />
      <div className="flex-1 overflow-y-auto p-8">
        <DashboardClient trades={trades ?? []} />
      </div>
    </>
  )
}
