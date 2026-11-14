import { createClient } from '@/lib/supabase/server'
import { accountContext, accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import TradesClient from './TradesClient'
import { fetchAll } from '@/lib/supabase/fetchAll'

export default async function TradesPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { accounts, selection } = await accountContext(supabase, user!.id)
  const params = await searchParams

  // Paged via fetchAll: PostgREST returns at most 1,000 rows per request, so a bare
  // .limit(5000) silently stopped at 1,000. 'id' is the unique tiebreaker paging needs.
  const { data: trades } = await fetchAll((from, to) => supabase
    .from('trades')
    .select('*')
    .eq('user_id', user!.id).match(accountMatch(selection))
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, to), 5000)

  return (
    <>
      <Header title="Trades" />
      <div className="flex-1 overflow-y-auto p-8">
        {/* Key on the filter params: they seed useState once, so navigating between two
            /trades URLs (calendar day-link → sidebar "Trades") must remount the client
            or the stale date filter sticks while the URL says otherwise. */}
        <TradesClient key={`${params.from ?? ''}|${params.to ?? ''}`} trades={trades ?? []} initialFrom={params.from ?? ''} initialTo={params.to ?? ''}
          accountNames={selection === 'all' && accounts.length > 1 ? Object.fromEntries(accounts.map(a => [a.id, a.name])) : undefined} />
      </div>
    </>
  )
}
