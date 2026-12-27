import { getServerSupabase, getUser, getAccountContext } from '@/lib/session'
import { accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import EdgesClient from './EdgesClient'
import { statsTrades } from '@/lib/splitFills'
import { fetchAll } from '@/lib/supabase/fetchAll'

// What each edge has actually done for you, from the trades you tagged. The
// external scanner's reports (edge_signals) are no longer shown: their stats were
// unverified and partly wrong, and the scanner runs only now and then. The table
// is left in place.
export default async function EdgesPage() {
  const supabase = await getServerSupabase()

  const user = await getUser()
  const { selection } = await getAccountContext(user!.id)
  // Closed trades only — an open position has no result to credit to its edge.
  // Paged (PostgREST caps each request at 1,000 rows); newest-first so the 5,000
  // cap trims old history, with 'id' as the unique tiebreaker paging needs.
  const { data: trades, error } = await fetchAll((from, to) => supabase
    .from('trades')
    .select('edges, net_pnl, date, time, symbol, side, entry_price, account_id, created_at')
    .eq('user_id', user!.id).match(accountMatch(selection))
    .not('net_pnl', 'is', null)
    .order('date', { ascending: false })
    .order('id')
    .range(from, to), 5000)

  return (
    <>
      <Header title="Edges" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8 space-y-6">
        {error && (
          <div className="px-4 py-3 rounded-lg text-sm" style={{ background: 'color-mix(in srgb, var(--red) 10%, transparent)', border: '1px solid var(--red)', color: 'var(--red)' }}>
            Could not load your trades: {error.message}
          </div>
        )}
        <EdgesClient trades={statsTrades(trades, selection)} />
      </div>
    </>
  )
}
