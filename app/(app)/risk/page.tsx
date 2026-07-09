import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import { DEFAULT_ACCOUNT } from '@/lib/risk'
import type { AccountSettings } from '@/lib/types'
import RiskClient from './RiskClient'

export default async function RiskPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: settings } = await supabase
    .from('account_settings').select('*').eq('user_id', user!.id).maybeSingle()

  const account: AccountSettings = settings ?? { ...DEFAULT_ACCOUNT, user_id: user!.id }

  let tradesQuery = supabase
    .from('trades')
    .select('date, time, created_at, net_pnl, side, asset_type, entry_price, exit_qty, point_value, mae_price, mfe_price')
    .eq('user_id', user!.id)
    .not('net_pnl', 'is', null)
  // Ignore a future-dated eval start (e.g. pre-configured for Monday) — filtering on
  // it would hide ALL trades and zero out today's loss-limit tracking.
  const todayISO = new Date().toISOString().slice(0, 10)
  if (account.eval_start_date && account.eval_start_date <= todayISO) {
    tradesQuery = tradesQuery.gte('date', account.eval_start_date)
  }
  // Descending + limit keeps the NEWEST 5000 rows when the account outgrows the cap
  // (ascending would silently drop today's trades). computeAccountStatus re-sorts.
  const { data: trades } = await tradesQuery
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(5000)

  return (
    <>
      <Header title="Risk" />
      <div className="flex-1 overflow-y-auto p-8">
        <RiskClient trades={trades ?? []} account={account} configured={!!settings} />
      </div>
    </>
  )
}
