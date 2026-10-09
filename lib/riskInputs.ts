import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_ACCOUNT, serverCurrentTradingDate, shiftDateISO, tradingDate, type RiskTrade } from './risk'
import type { AccountSettings } from './types'

// Account settings + the current eval's trades, shaped for computeAccountStatus().
// Shared by the Risk page and the app-wide risk alert banner so both always agree.
export async function loadRiskInputs(supabase: SupabaseClient, userId: string): Promise<{
  account: AccountSettings
  configured: boolean
  trades: RiskTrade[]
}> {
  // A loosened limit scheduled for today takes effect before anything reads it.
  await supabase.rpc('apply_due_account_settings')
  const { data: settings } = await supabase
    .from('account_settings').select('*').eq('user_id', userId).maybeSingle()

  const account: AccountSettings = settings ?? { ...DEFAULT_ACCOUNT, user_id: userId }

  // Open positions (net_pnl NULL) are included, not filtered out — an intraday-mode
  // account (Apex/Topstep) trails UNREALIZED equity peaks/dips too, so a still-open
  // trade with a deep journaled MAE needs to be able to trip the trailing-drawdown
  // breach check in real time, not just once it closes.
  let tradesQuery = supabase
    .from('trades')
    .select('date, time, created_at, net_pnl, side, asset_type, entry_price, entry_qty, exit_qty, point_value, mae_price, mfe_price')
    .eq('user_id', userId)
  // Ignore a future-dated eval start (e.g. pre-configured for Monday) — filtering on
  // it would hide ALL trades and zero out today's loss-limit tracking. Vercel
  // functions run in UTC, so this MUST use the ET-aware trading day, not
  // toISOString() — otherwise the clamp flips on at ~8pm ET (once UTC has already
  // rolled to tomorrow) and wipes the risk view mid-session for any eval pre-dated
  // to that now-current UTC date.
  const todayTradingDate = serverCurrentTradingDate()
  let evalFilterApplied = false
  if (account.eval_start_date && account.eval_start_date <= todayTradingDate) {
    // Query one calendar day early to catch the eval's first Sunday-evening Globex
    // session — it's dated the PRIOR calendar day but belongs to eval_start_date's
    // trading day. The exact cut happens below, in JS, via tradingDate().
    tradesQuery = tradesQuery.gte('date', shiftDateISO(account.eval_start_date, -1))
    evalFilterApplied = true
  }
  // Descending + limit keeps the NEWEST 5000 rows when the account outgrows the cap
  // (ascending would silently drop today's trades). computeAccountStatus re-sorts.
  const { data: rawTrades } = await tradesQuery
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(5000)

  // Drop the prior day's non-evening trades that the -1-day query floor let through
  // (only that Sunday-evening slice belongs to the eval; everything else on that
  // calendar day predates it).
  const trades = evalFilterApplied
    ? (rawTrades ?? []).filter(t => tradingDate(t.date, t.time) >= account.eval_start_date!)
    : (rawTrades ?? [])

  return { account, configured: !!settings, trades }
}
