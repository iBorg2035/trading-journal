import { getServerSupabase, getUser, getAccountContext } from '@/lib/session'
import { accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import DashboardClient from './DashboardClient'
import { collapseCopies } from '@/lib/copies'
import { fetchAll } from '@/lib/supabase/fetchAll'

export default async function DashboardPage() {
  const supabase = await getServerSupabase()
  const user = await getUser()
  const { selection } = await getAccountContext(user!.id)

  // Paged via fetchAll: PostgREST returns at most 1,000 rows per request, so a bare
  // .limit(5000) silently stopped at 1,000. 'id' is the unique tiebreaker paging needs.
  const { data: trades } = await fetchAll((from, to) => supabase
    .from('trades')
    .select('date, time, symbol, asset_type, side, net_pnl, gross_pnl, fees, id, entry_price, stop_loss, exit_qty, point_value, created_at, account_id')
    .eq('user_id', user!.id).match(accountMatch(selection))
    .not('net_pnl', 'is', null)
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, to), 5000)

  return (
    <>
      <Header title="Dashboard" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        {(trades?.length ?? 0) === 5000 && (
          <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Showing your most recent 5,000 trades.</p>
        )}
        <DashboardClient trades={selection === 'lead' ? collapseCopies(trades ?? []) : trades ?? []} />
      </div>
    </>
  )
}
