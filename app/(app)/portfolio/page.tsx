import { createClient } from '@/lib/supabase/server'
import { accountContext, accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import PortfolioClient from './PortfolioClient'

export default async function PortfolioPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { selection } = await accountContext(supabase, user!.id)

  // Both open (net_pnl NULL) and closed trades — the page shows current positions
  // on top of per-symbol history. Full row (not a narrow column list) so an open
  // position can be edited/closed straight from here via the same TradeModal used
  // elsewhere, and so exposure can be computed from point_value.
  const { data: trades } = await supabase
    .from('trades')
    .select('*')
    .eq('user_id', user!.id).match(accountMatch(selection))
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
