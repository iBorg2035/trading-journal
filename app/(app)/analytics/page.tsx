import { createClient } from '@/lib/supabase/server'
import { accountContext, accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import AnalyticsClient from './AnalyticsClient'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { loadRuleChecks } from '@/lib/ruleChecks'

export default async function AnalyticsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { selection } = await accountContext(supabase, user!.id)

  // Fetch newest-first so the 5000-row cap trims OLD history, not this week's trades
  // (ascending + limit would freeze analytics in the past for high-volume accounts),
  // then restore chronological order for streak/equity math.
  // Paged via fetchAll: PostgREST returns at most 1,000 rows per request, so a bare
  // .limit(5000) silently stopped at 1,000. 'id' is the unique tiebreaker paging needs.
  const { data } = await fetchAll((from, to) => supabase
    .from('trades')
    .select('date, time, exit_time, net_pnl, gross_pnl, fees, asset_type, side, symbol, entry_price, exit_price, entry_qty, exit_qty, point_value, stop_loss, take_profit, mae_price, mfe_price, session, setup_tags, pretrade')
    .eq('user_id', user!.id).match(accountMatch(selection))
    .not('net_pnl', 'is', null)
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, to), 5000)
  const trades = data.reverse()
  const { rules, days: ruleDays } = await loadRuleChecks(supabase, user!.id)

  return (
    <>
      <Header title="Analytics" />
      <div className="flex-1 overflow-y-auto p-8">
        {trades.length === 5000 && (
          <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Showing your most recent 5,000 trades.</p>
        )}
        <AnalyticsClient trades={trades} rules={rules.map(r => ({ id: r.id, name: r.name }))} ruleDays={ruleDays} />
      </div>
    </>
  )
}
