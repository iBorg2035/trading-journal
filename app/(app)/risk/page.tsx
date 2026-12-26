import { getServerSupabase, getUser, getAccountContext, getPlanRules, getRiskInputs } from '@/lib/session'
import Header from '@/components/Header'
import { selectedAccounts, isCombined } from '@/lib/accounts'
import { statsTrades } from '@/lib/splitFills'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { dailyPnls, weekdaysBetween } from '@/lib/passOdds'
import { maxLossOn } from '@/lib/planRules'
import { serverCurrentTradingDate, shiftDateISO, tradingDate, etCalendarDate } from '@/lib/risk'
import type { OddsSample } from '@/components/PassOdds'
import type { Account } from '@/lib/types'
import RiskClient from './RiskClient'
import ActiveRiskSummary from '@/components/ActiveRiskSummary'

// Pass/bust odds sample: the account's own daily results, or — when it has fewer than
// this many — the trader's recent days across every account, copies counted once.
const OWN_DAYS_NEEDED = 10
const POOL_LOOKBACK_DAYS = 180
const DEFAULT_HORIZON = 60

const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export default async function RiskPage() {
  const user = await getUser()
  // Cached per request — the layout's sidebar reads the same rules.
  const [{ accounts, selection }, plan] = await Promise.all([getAccountContext(user!.id), getPlanRules(user!.id)])
  // "All accounts" shows every active account; a single selection shows just that one.
  const shown = isCombined(selection) ? accounts.filter(a => a.status === 'active') : selectedAccounts(accounts, selection)
  // Cached per account id (lib/session) — the layout's risk banner already loaded these.
  const inputs = await Promise.all(shown.map(a => getRiskInputs(a.id)))
  // One account selected: the other active accounts too, at a glance (the app-wide
  // risk banner is hidden on this page, so a tight cushion would otherwise go unseen).
  const others = isCombined(selection) ? [] : accounts.filter(a => a.status === 'active' && a.id !== selection)
  const otherInputs = await Promise.all(others.map(a => getRiskInputs(a.id)))

  // Completed trading days only — today's partial day would skew the sample.
  const today = serverCurrentTradingDate()
  const calendarToday = etCalendarDate()
  const isWeekday = (iso: string) => { const d = new Date(`${iso}T12:00:00Z`).getUTCDay(); return d !== 0 && d !== 6 }
  const completed = <T extends { date: string; time: string | null }>(ts: T[]) => ts.filter(t => tradingDate(t.date, t.time) < today)
  const own = new Map(inputs.map(({ account, trades }) => [account.id, dailyPnls(completed(trades))]))
  let pooled: number[] | null = null
  if ([...own.values()].some(d => d.length < OWN_DAYS_NEEDED)) {
    const supabase = await getServerSupabase()
    const { data } = await fetchAll((from, to) => supabase
      .from('trades')
      .select('id, date, time, net_pnl, symbol, side, entry_price, account_id, created_at')
      .eq('user_id', user!.id)
      .not('net_pnl', 'is', null)
      .gte('date', shiftDateISO(today, -POOL_LOOKBACK_DAYS))
      .order('date', { ascending: false })
      .order('id')
      .range(from, to), 5000)
    pooled = dailyPnls(completed(statsTrades(data ?? [], 'lead')))
  }
  const oddsFor = (account: Account): OddsSample => {
    const mine = own.get(account.id) ?? []
    const usePool = mine.length < OWN_DAYS_NEEDED && pooled != null && pooled.length > mine.length
    // Expiry is a calendar date (like ExpiryAlert), not the 6pm-rolling trading day.
    // Days left count today when it's a weekday, then each weekday through expiry.
    const expired = !!account.expires_on && account.expires_on < calendarToday
    const left = !account.expires_on || expired ? 0 : weekdaysBetween(calendarToday, account.expires_on) + (isWeekday(calendarToday) ? 1 : 0)
    return {
      expired,
      days: usePool ? pooled! : mine,
      pooled: usePool,
      horizon: left > 0 ? Math.min(left, 120) : DEFAULT_HORIZON,
      untilExpiry: left > 0,
      profitTarget: account.profit_target,
    }
  }

  return (
    <>
      <Header title="Risk" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8 space-y-10">
        {otherInputs.length > 0 && <ActiveRiskSummary accounts={otherInputs} />}
        {inputs.length === 0 && (
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No accounts yet — add one in Settings.</p>
        )}
        {inputs.map(({ account, trades, payouts }) => {
          const pnl = trades.reduce((s, t) => s + (t.net_pnl ?? 0), 0)
          const toGo = account.profit_target != null ? account.profit_target - pnl : null
          return (
            <section key={account.id} className="space-y-4">
              {inputs.length > 1 || account.kind === 'evaluation' ? (
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <h2 className="text-lg font-semibold">{account.name}</h2>
                  <span className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    {account.kind}{account.prop_firm ? ` · ${account.prop_firm}` : ''}{account.expires_on ? ` · expires ${account.expires_on}` : ''}
                  </span>
                  {toGo != null && (
                    <span className="text-sm" style={{ color: toGo <= 0 ? 'var(--green)' : 'var(--text-muted)' }}>
                      {toGo <= 0 ? `Profit target ${money(account.profit_target!)} reached` : `${money(toGo)} to the ${money(account.profit_target!)} profit target`}
                    </span>
                  )}
                </div>
              ) : null}
              <RiskClient trades={trades} payouts={payouts} account={account} configured odds={oddsFor(account)}
                maxLoss={maxLossOn(plan.rules, today)} planFailed={!!plan.error} />
            </section>
          )
        })}
      </div>
    </>
  )
}
