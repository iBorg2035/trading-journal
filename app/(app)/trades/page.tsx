import { getServerSupabase, getUser, getAccountContext, getRuleCheck, getOwner, readForView } from '@/lib/session'
import { accountMatch, isCombined } from '@/lib/accounts'
import Header from '@/components/Header'
import { parseRuleFilter } from '@/lib/planRules'
import TradesClient from './TradesClient'
import { statsRows } from '@/lib/splitFills'
import { fetchAll } from '@/lib/supabase/fetchAll'

export default async function TradesPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; rule?: string }> }) {
  const supabase = await getServerSupabase()
  const user = await getUser()
  const params = await searchParams
  const initialRule = parseRuleFilter(params.rule)

  // Paged via fetchAll: PostgREST returns at most 1,000 rows per request, so a bare
  // .limit(5000) silently stopped at 1,000. 'id' is the unique tiebreaker paging needs.
  const [{ selection, data: { data: trades } }, { accounts }, ruleCheck, owner] = await Promise.all([
    readForView(user!.id, view => fetchAll((from, to) => supabase
      .from('trades')
      .select('*')
      .eq('user_id', user!.id).match(accountMatch(view))
      .order('date', { ascending: false })
      .order('time', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to), 5000)),
    getAccountContext(user!.id), getRuleCheck(user!.id), getOwner(),
  ])

  return (
    <>
      <Header title="Trades" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        {/* Key on the filter params: they seed useState once, so navigating between two
            /trades URLs (calendar day-link → sidebar "Trades") must remount the client
            or the stale date filter sticks while the URL says otherwise. */}
        <TradesClient key={`${params.from ?? ''}|${params.to ?? ''}|${initialRule}`} trades={statsRows(trades ?? [], selection)} initialFrom={params.from ?? ''} initialTo={params.to ?? ''}
          accountNames={isCombined(selection) && accounts.length > 1 ? Object.fromEntries(accounts.map(a => [a.id, a.name])) : undefined}
          ruleCheck={ruleCheck} initialRule={initialRule} canReplay={owner !== false} />
      </div>
    </>
  )
}
