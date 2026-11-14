import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import { shiftDateISO, serverCurrentTradingDate } from '@/lib/risk'
import { accountContext } from '@/lib/accounts'
import { FREQUENT_WINDOW_DAYS } from '@/lib/limits'
import PlanClient from './PlanClient'
import { fetchAll } from '@/lib/supabase/fetchAll'

export default async function PlanPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const uid = user!.id
  const { accounts, selection } = await accountContext(supabase, uid)
  // 'All accounts' shows every active account; otherwise just the selected one.
  const shown = selection === 'all' ? accounts.filter(a => a.status === 'active') : accounts.filter(a => a.id === selection)
  const shownIds = shown.map(a => a.id)

  // Trades from the history window, for "loosened after a red day" flags.
  const today = serverCurrentTradingDate()
  const since = shiftDateISO(today, -120)
  const [{ data: plan }, { data: checks }, { data: rules }, { data: history }, { data: trades }] = await Promise.all([
    supabase.from('trading_plan').select('plan_text, updated_at').eq('user_id', uid).maybeSingle(),
    supabase.from('pretrade_checks').select('*').eq('user_id', uid).order('sort_order'),
    supabase.from('rules').select('*').eq('user_id', uid).order('sort_order'),
    supabase.from('settings_history').select('*').eq('user_id', uid).in('account_id', shownIds).order('changed_at', { ascending: false }).limit(200),
    // Paged (PostgREST caps each request at 1,000 rows); 'id' is the unique tiebreaker.
    fetchAll((from, to) => supabase.from('trades').select('date, time, created_at, net_pnl, account_id').eq('user_id', uid).in('account_id', shownIds).gte('date', since).not('net_pnl', 'is', null)
      .order('date', { ascending: false }).order('id').range(from, to), 5000),
  ])

  return (
    <>
      <Header title="Trading Plan" />
      <div className="flex-1 overflow-y-auto p-8">
        <PlanClient
          userId={uid}
          accounts={shown}
          planText={plan?.plan_text ?? ''}
          planUpdatedAt={plan?.updated_at ?? null}
          pretradeItems={checks ?? []}
          rules={rules ?? []}
          history={history ?? []}
          trades={trades ?? []}
          frequentCutoff={shiftDateISO(today, -(FREQUENT_WINDOW_DAYS - 1))}
        />
      </div>
    </>
  )
}
