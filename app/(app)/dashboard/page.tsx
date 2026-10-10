import { createClient } from '@/lib/supabase/server'
import { accountContext, accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import DashboardClient from './DashboardClient'

export default async function DashboardPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { selection } = await accountContext(supabase, user!.id)

  const { data: trades } = await supabase
    .from('trades')
    .select('date, time, symbol, asset_type, side, net_pnl, gross_pnl, fees, id, entry_price, stop_loss, exit_qty, point_value, created_at')
    .eq('user_id', user!.id).match(accountMatch(selection))
    .not('net_pnl', 'is', null)
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(5000)

  return (
    <>
      <Header title="Dashboard" />
      <div className="flex-1 overflow-y-auto p-8">
        {(trades?.length ?? 0) === 5000 && (
          <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Showing your most recent 5,000 trades.</p>
        )}
        <DashboardClient trades={trades ?? []} />
      </div>
    </>
  )
}
