import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import PortfolioClient from './PortfolioClient'

export default async function PortfolioPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  // Both open (net_pnl NULL) and closed trades — the page shows current positions
  // on top of per-symbol history.
  const { data: trades } = await supabase
    .from('trades')
    .select('id, date, symbol, asset_type, side, entry_price, exit_price, entry_qty, exit_qty, fees, net_pnl, gross_pnl')
    .eq('user_id', user!.id)
    .order('date', { ascending: false })
    .limit(5000)

  return (
    <>
      <Header title="Portfolio" />
      <div className="flex-1 overflow-y-auto p-8">
        <PortfolioClient trades={trades ?? []} />
      </div>
    </>
  )
}
