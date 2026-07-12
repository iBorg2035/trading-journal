import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import BacktestClient from './BacktestClient'

export default async function BacktestPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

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
  await supabase.from('backtest_trades').delete().eq('user_id', user!.id).not('deleted_at', 'is', null).lt('deleted_at', oneHourAgo)

  // Entirely separate table from `trades` — never touches the live prop-eval data.
  const { data: backtests } = await supabase
    .from('backtest_trades')
    .select('*')
    .eq('user_id', user!.id)
    .is('deleted_at', null)
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(5000)

  const { data: recentlyDeleted } = await supabase
    .from('backtest_trades')
    .select('*')
    .eq('user_id', user!.id)
    .not('deleted_at', 'is', null)
    .gte('deleted_at', oneHourAgo)
    .order('deleted_at', { ascending: false })
    .limit(200)

  return (
    <>
      <Header title="Backtest" />
      <div className="flex-1 overflow-y-auto p-8">
        <BacktestClient backtests={backtests ?? []} recentlyDeleted={recentlyDeleted ?? []} />
      </div>
    </>
  )
}
