import type { ComponentProps } from 'react'
import { getServerSupabase, getUser, getMarketCalendar, readForView } from '@/lib/session'
import { newsOnly } from '@/lib/marketCalendar'
import { accountMatch, type AccountSelection } from '@/lib/accounts'
import Header from '@/components/Header'
import AnalyticsClient from './AnalyticsClient'
import { statsTrades } from '@/lib/splitFills'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { loadRuleChecks } from '@/lib/ruleChecks'

export default async function AnalyticsPage() {
  const supabase = await getServerSupabase()
  const user = await getUser()

  // Fetch newest-first so the 5000-row cap trims OLD history, not this week's trades
  // (ascending + limit would freeze analytics in the past for high-volume accounts),
  // then restore chronological order for streak/equity math.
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
  // account_id: Behavior Patterns keeps each account's trade sequence separate.
  const BASE = 'date, time, exit_time, net_pnl, gross_pnl, fees, asset_type, side, symbol, entry_price, exit_price, entry_qty, exit_qty, point_value, stop_loss, take_profit, mae_price, mfe_price, session, setup_tags, pretrade, exit_reason, playbook, emotion, account_id, created_at'
  const [{ selection, data }, { rules, days: ruleDays }, { calendar }] = await Promise.all([
    readForView(user!.id, async view => {
      let { data, error } = await load(view, `${BASE}, mistakes, followed_plan, reviewed, rating`)
      // Until the 2026-11-24 migrations add the Review and rating columns, selecting them
      // fails the whole query — drop what's missing so Analytics still works without it.
      if (error && /rating/.test(error.message)) ({ data, error } = await load(view, `${BASE}, mistakes, followed_plan, reviewed`))
      if (error && /mistakes|followed_plan|reviewed/.test(error.message)) ({ data, error } = await load(view, BASE))
      return data
    }),
    loadRuleChecks(supabase, user!.id), getMarketCalendar(),
  ])
  // A select built from a variable string can't be typed by supabase-js.
  const rows = (data as unknown as ComponentProps<typeof AnalyticsClient>['trades']).reverse()
  // 'lead' view: copy-traded fills on other accounts counted once (lib/copies).
  const trades = statsTrades(rows, selection)

  return (
    <>
      <Header title="Analytics" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        {trades.length === 5000 && (
          <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Showing your most recent 5,000 trades.</p>
        )}
        <AnalyticsClient trades={trades} rules={rules.map(r => ({ id: r.id, name: r.name }))} ruleDays={ruleDays} calendar={newsOnly(calendar)} />
      </div>
    </>
  )
}
