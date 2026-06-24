import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import AnalyticsClient from './AnalyticsClient'

export default async function AnalyticsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: trades } = await supabase
    .from('trades')
    .select('date, time, exit_time, net_pnl, gross_pnl, fees, asset_type, side, symbol, entry_price, exit_price, entry_qty, exit_qty, point_value, stop_loss, take_profit, mae_price, mfe_price, session, setup_tags')
    .eq('user_id', user!.id)
    .order('date', { ascending: true })
    .order('time', { ascending: true, nullsFirst: true })
    .order('created_at', { ascending: true })
    .limit(5000)

  return (
    <>
      <Header title="Analytics" />
      <div className="flex-1 overflow-y-auto p-8">
        <AnalyticsClient trades={trades ?? []} />
      </div>
    </>
  )
}
