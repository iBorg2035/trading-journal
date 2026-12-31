import type { ComponentProps } from 'react'
import { getServerSupabase, getUser, getAccountContext, getGoals, getRuleCheck, getMarketCalendar, getTradeLimits, getOwner, readForView } from '@/lib/session'
import { newsOnly } from '@/lib/marketCalendar'
import { accountMatch, type AccountSelection } from '@/lib/accounts'
import Header from '@/components/Header'
import DashboardClient from './DashboardClient'
import OrbLivePanel from '@/components/OrbLivePanel'
import TradePlanPanel from '@/components/TradePlanPanel'
import FirstSteps from '@/components/FirstSteps'
import SetupTagger from '@/components/SetupTagger'
import { needsSetup } from '@/lib/setupTags'
import { statsTrades } from '@/lib/splitFills'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { serverCurrentTradingDate } from '@/lib/risk'
import { goalsByPeriod, isMissingGoalsTable } from '@/lib/goals'

export default async function DashboardPage() {
  const supabase = await getServerSupabase()
  const user = await getUser()

  // Paged via fetchAll: PostgREST returns at most 1,000 rows per request, so a bare
  // .limit(5000) silently stopped at 1,000. 'id' is the unique tiebreaker paging needs.
  const load = (selection: AccountSelection, cols: string) => fetchAll((from, to) => supabase
    .from('trades')
    .select(cols)
    .eq('user_id', user!.id).match(accountMatch(selection))
    .not('net_pnl', 'is', null)
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, to), 5000)
  // exit_time onward feed the coach insights (hold times, sessions, your own tags);
  // entry_qty, the rule checks (max contracts).
  const BASE = 'date, time, symbol, asset_type, side, net_pnl, gross_pnl, fees, id, entry_price, stop_loss, exit_qty, point_value, created_at, account_id, exit_time, session, playbook, emotion, entry_qty, setup_tags'
  const [{ selection, data: tradesRes }, { accounts }, ruleCheck, { calendar }, limits, owner] = await Promise.all([
    readForView(user!.id, async view => {
      let res = await load(view, `${BASE}, mistakes, followed_plan, rating`)
      // Columns from later migrations: drop what isn't there yet rather than failing.
      if (res.error && /rating/.test(res.error.message)) res = await load(view, `${BASE}, mistakes, followed_plan`)
      if (res.error && /mistakes|followed_plan/.test(res.error.message)) res = await load(view, BASE)
      return res
    }),
    getAccountContext(user!.id), getRuleCheck(user!.id), getMarketCalendar(), getTradeLimits(user!.id), getOwner(),
  ])
  const goalsRes = await getGoals(user!.id, selection) // from the shared read
  // A select built from a variable string can't be typed by supabase-js.
  const trades = (tradesRes.data ?? []) as unknown as ComponentProps<typeof DashboardClient>['trades']
  const counted = statsTrades(trades, selection)
  const today = serverCurrentTradingDate()
  const active = accounts.filter(a => a.status === 'active')
  const goalsMissing = isMissingGoalsTable(goalsRes.error?.message)
  const scopeLabel = selection === 'all' ? 'All accounts'
    : selection === 'lead' ? 'All accounts · copies once'
    : accounts.find(a => a.id === selection)?.name ?? 'This account'

  return (
    <>
      <Header title="Dashboard" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        {trades.length === 5000 && (
          <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Showing your most recent 5,000 trades.</p>
        )}
        {owner !== false && (
          <>
            <TradePlanPanel limits={limits} />
            <OrbLivePanel />
            <SetupTagger trades={needsSetup(counted, active.map(a => a.id), today)}
              accountNames={active.length > 1 ? Object.fromEntries(active.map(a => [a.id, a.name])) : undefined} />
          </>
        )}
        {accounts.length === 0 && trades.length === 0 && !tradesRes.error ? <FirstSteps /> : <DashboardClient
          trades={counted}
          userId={user!.id}
          goals={{
            scope: selection,
            scopeLabel,
            initial: goalsRes.error ? {} : goalsByPeriod(goalsRes.data ?? []),
            unavailable: goalsMissing,
            error: goalsRes.error && !goalsMissing ? goalsRes.error.message : null,
          }}
          today={today}
          ruleCheck={ruleCheck}
          calendar={newsOnly(calendar)}
        />}
      </div>
    </>
  )
}
