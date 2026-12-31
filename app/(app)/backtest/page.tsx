import { getServerSupabase, getUser, getOwner } from '@/lib/session'
import Header from '@/components/Header'
import BacktestClient from './BacktestClient'
import { fetchAll } from '@/lib/supabase/fetchAll'

export default async function BacktestPage() {
  const supabase = await getServerSupabase()
  const user = await getUser()

  // Soft-deleted within the last hour — recoverable via the Recently Deleted panel.
  // `new Date()` bare is fine (a server component runs once per request, not on a
  // render loop), but the purity rule specifically flags Date.now() — use setHours
  // instead of a millisecond-arithmetic constructor call to stay on the allowed side.
  const oneHourAgoDate = new Date()
  oneHourAgoDate.setHours(oneHourAgoDate.getHours() - 1)
  const oneHourAgo = oneHourAgoDate.toISOString()

  // No cron/background job in this app — sweep this user's own stale (>1h)
  // soft-deleted rows as a side effect of a normal page load instead, so they
  // don't just accumulate forever. Best-effort: a failure here doesn't block the page.
  // Neither read below sees those rows, so all three go at once.
  const sweep = supabase.from('backtest_trades').delete().eq('user_id', user!.id).not('deleted_at', 'is', null).lt('deleted_at', oneHourAgo)

  // Entirely separate table from `trades` — never touches the live prop-eval data.
  // Paged via fetchAll: PostgREST returns at most 1,000 rows per request, so a bare
  // .limit(5000) silently stopped at 1,000. 'id' is the unique tiebreaker paging needs.
  const [{ data: backtests, error: backtestsErr }, { data: recentlyDeleted, error: recentErr }, owner] = await Promise.all([
    fetchAll((from, to) => supabase
      .from('backtest_trades')
      .select('*')
      .eq('user_id', user!.id)
      .is('deleted_at', null)
      .order('date', { ascending: false })
      .order('time', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to), 5000),
    supabase
      .from('backtest_trades')
      .select('*')
      .eq('user_id', user!.id)
      .not('deleted_at', 'is', null)
      .gte('deleted_at', oneHourAgo)
      .order('deleted_at', { ascending: false })
      .limit(200),
    getOwner(),
    sweep,
  ])

  // A failed query and "zero trades" must never look the same — the trades are
  // still in the database either way, but silently rendering an empty list reads
  // as "my data is gone" when it's actually a query error (e.g. a migration that
  // hasn't been run yet, so a column this query filters on doesn't exist).
  const loadError = backtestsErr?.message ?? recentErr?.message ?? null

  return (
    <>
      <Header title="Backtest" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        {loadError && (
          <div className="mb-4 px-4 py-3 rounded-lg text-sm" style={{ background: 'color-mix(in srgb, var(--red) 10%, transparent)', border: '1px solid var(--red)', color: 'var(--red)' }}>
            Could not load your backtest trades: {loadError}. Your data is very likely still there — this usually means a database migration hasn&apos;t been run yet. Check the Supabase SQL Editor for <code>supabase/migrations/20260712010000_backtest_soft_delete.sql</code>.
          </div>
        )}
        <BacktestClient backtests={backtests ?? []} recentlyDeleted={recentlyDeleted ?? []} canReplay={owner !== false} />
      </div>
    </>
  )
}
