import { createClient } from '@/lib/supabase/server'
import { accountContext, accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import ReplayClient from './ReplayClient'

export default async function ReplayPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { selection } = await accountContext(supabase, user!.id)

  const { data: trades } = await supabase
    .from('trades')
    .select('id, date, time, exit_time, symbol, side, entry_price, exit_price, stop_loss, take_profit, mae_price, mfe_price, net_pnl, exit_qty')
    .eq('user_id', user!.id).match(accountMatch(selection))
    .not('net_pnl', 'is', null)
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .limit(5000)

  return (
    <>
      <Header title="Replay" />
      <div className="flex-1 overflow-y-auto p-8">
        <ReplayClient trades={trades ?? []} />
      </div>
    </>
  )
}
