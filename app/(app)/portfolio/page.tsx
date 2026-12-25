import { getServerSupabase, getUser, getAccountContext } from '@/lib/session'
import { accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import PortfolioClient from './PortfolioClient'
import { combineSplitFills, statsTrades } from '@/lib/splitFills'
import { isOpenTrade } from '@/lib/types'
import { fetchAll } from '@/lib/supabase/fetchAll'

export default async function PortfolioPage() {
  const supabase = await getServerSupabase()
  const user = await getUser()
  const { selection } = await getAccountContext(user!.id)

  // Both open (net_pnl NULL) and closed trades — the page shows current positions
  // on top of per-symbol history. Full row (not a narrow column list) so an open
  // position can be edited/closed straight from here via the same TradeModal used
  // elsewhere, and so exposure can be computed from point_value.
  // Paged via fetchAll: PostgREST returns at most 1,000 rows per request, so a bare
  // .limit(5000) silently stopped at 1,000. 'id' is the unique tiebreaker paging needs.
  const { data: trades } = await fetchAll((from, to) => supabase
    .from('trades')
    .select('*')
    .eq('user_id', user!.id).match(accountMatch(selection))
    .order('date', { ascending: false })
    .order('id')
    .range(from, to), 5000)

  // Closed trades are counted like on every stats page (copies once in the 'lead' view).
  // Open positions are all listed: each account's copy has to be closed on its own.
  const rows = trades ?? []
  const shown = [
    ...combineSplitFills(rows.filter(t => isOpenTrade(t))),
    ...statsTrades(rows.filter(t => !isOpenTrade(t)), selection),
  ]

  return (
    <>
      <Header title="Portfolio" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        <PortfolioClient trades={shown} />
      </div>
    </>
  )
}
