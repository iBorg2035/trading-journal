import { getServerSupabase, getUser, getAccountContext } from '@/lib/session'
import { accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import IctClient from './IctClient'
import { statsTrades } from '@/lib/splitFills'
import { fetchAll } from '@/lib/supabase/fetchAll'

// ICT study notes with the trader's own results per concept. The explanations are
// written for this journal; the original material is on ICT's site (linked, not copied).
export default async function IctPage() {
  const supabase = await getServerSupabase()
  const user = await getUser()
  const { selection } = await getAccountContext(user!.id)

  // Closed trades only (a result is needed). Live trades follow the sidebar's account
  // choice; backtests aren't tied to an account. Paged: PostgREST caps a request at
  // 1,000 rows; 'id' is the unique tiebreaker paging needs.
  const [{ data: trades, error }, { data: backtests, error: btError }] = await Promise.all([
    fetchAll((from, to) => supabase.from('trades')
      .select('date, time, net_pnl, setup_tags, strategy, playbook, edges, symbol, side, entry_price, account_id, created_at')
      .eq('user_id', user!.id).match(accountMatch(selection))
      .not('net_pnl', 'is', null)
      .order('date', { ascending: false }).order('id')
      .range(from, to), 5000),
    fetchAll((from, to) => supabase.from('backtest_trades')
      .select('date, time, net_pnl, setup_tags, strategy, playbook')
      .eq('user_id', user!.id).is('deleted_at', null)
      .not('net_pnl', 'is', null)
      .order('date', { ascending: false }).order('id')
      .range(from, to), 5000),
  ])

  return (
    <>
      <Header title="ICT" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8 space-y-6">
        {(error || btError) && (
          <div className="px-4 py-3 rounded-lg text-sm" style={{ background: 'color-mix(in srgb, var(--red) 10%, transparent)', border: '1px solid var(--red)', color: 'var(--red)' }}>
            Could not load your {error ? 'trades' : 'backtests'}: {(error ?? btError)!.message}
          </div>
        )}
        <IctClient
          trades={statsTrades(trades ?? [], selection)}
          backtests={backtests ?? []}
        />
      </div>
    </>
  )
}
