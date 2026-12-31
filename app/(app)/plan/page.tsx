import { isCombined } from '@/lib/accounts'
import { getServerSupabase, getUser, getAccountContext, getPlanRules } from '@/lib/session'
import PlanRulesCard from '@/components/PlanRulesCard'
import Header from '@/components/Header'
import { shiftDateISO, serverCurrentTradingDate } from '@/lib/risk'
import { FREQUENT_WINDOW_DAYS } from '@/lib/limits'
import PlanClient from './PlanClient'
import { fetchAll } from '@/lib/supabase/fetchAll'

export default async function PlanPage() {
  const supabase = await getServerSupabase()
  const user = await getUser()
  const uid = user!.id

  // Trades from the history window, for "loosened after a red day" flags.
  const today = serverCurrentTradingDate()
  const since = shiftDateISO(today, -120)
  // The history and the trades are read for every account and the others left out below: that's
  // a few hundred small rows, and quicker than first waiting to hear which accounts are shown.
  const [{ accounts, selection }, { data: plan }, { data: checks }, { data: rules }, { data: history }, { data: trades }, checked] = await Promise.all([
    getAccountContext(uid),
    supabase.from('trading_plan').select('plan_text, updated_at').eq('user_id', uid).maybeSingle(),
    supabase.from('pretrade_checks').select('*').eq('user_id', uid).order('sort_order'),
    supabase.from('rules').select('*').eq('user_id', uid).order('sort_order'),
    // Paged (PostgREST caps each request at 1,000 rows); 'id' is the unique tiebreaker.
    fetchAll((from, to) => supabase.from('settings_history').select('*').eq('user_id', uid)
      .order('changed_at', { ascending: false }).order('id').range(from, to), 5000),
    fetchAll((from, to) => supabase.from('trades').select('date, time, created_at, net_pnl, account_id').eq('user_id', uid).gte('date', since).not('net_pnl', 'is', null)
      .order('date', { ascending: false }).order('id').range(from, to), 20000),
    getPlanRules(uid),
  ])
  // 'All accounts' shows every active account; otherwise just the selected one.
  const shown = isCombined(selection) ? accounts.filter(a => a.status === 'active') : accounts.filter(a => a.id === selection)
  const isShown = (row: { account_id: string | null }) => shown.some(a => a.id === row.account_id)

  return (
    <>
      <Header title="Trading Plan" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        <PlanClient
          userId={uid}
          accounts={shown}
          planText={plan?.plan_text ?? ''}
          planUpdatedAt={plan?.updated_at ?? null}
          pretradeItems={checks ?? []}
          rules={rules ?? []}
          history={history.filter(isShown).slice(0, 200)}
          trades={trades.filter(isShown)}
          frequentCutoff={shiftDateISO(today, -(FREQUENT_WINDOW_DAYS - 1))}
        >
          <PlanRulesCard userId={uid} initial={checked.rules} unavailable={checked.unavailable} extrasUnavailable={checked.extrasUnavailable} loadError={checked.error}
            today={today} accounts={shown} />
        </PlanClient>
      </div>
    </>
  )
}
