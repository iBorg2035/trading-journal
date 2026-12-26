import type { SupabaseClient } from '@supabase/supabase-js'
import { PAYOUT_DEDUCTED, serverCurrentTradingDate, shiftDateISO, tradingDate, type RiskPayout, type RiskTrade } from './risk'
import type { Account } from './types'
import type { PayoutRow } from './openPage'
import { fetchAll } from './supabase/fetchAll'

// One account's rules + its current-eval trades, shaped for computeAccountStatus().
// Shared by the Risk page and the app-wide risk alert banner so both always agree.
// (Pass an account from accountContext() in lib/accounts, which applies any scheduled
// settings change that's due first.)
export interface RiskInputs {
  account: Account
  trades: RiskTrade[]
  payouts: RiskPayout[]
}

export async function loadRiskInputs(supabase: SupabaseClient, account: Account): Promise<RiskInputs> {
  // Open positions (net_pnl NULL) are included, not filtered out — an intraday-mode
  // account (Apex/Topstep) trails UNREALIZED equity peaks/dips too, so a still-open
  // trade with a deep journaled MAE needs to be able to trip the trailing-drawdown
  // breach check in real time, not just once it closes.
  // Ignore a future-dated eval start (e.g. pre-configured for Monday) — filtering on
  // it would hide ALL trades and zero out today's loss-limit tracking. Vercel
  // functions run in UTC, so this MUST use the ET-aware trading day, not
  // toISOString() — otherwise the clamp flips on at ~8pm ET (once UTC has already
  // rolled to tomorrow) and wipes the risk view mid-session for any eval pre-dated
  // to that now-current UTC date.
  // Query one calendar day early to catch the eval's first Sunday-evening Globex
  // session — it's dated the PRIOR calendar day but belongs to eval_start_date's
  // trading day. The exact cut happens in riskInputsOf, in JS, via tradingDate().
  const dateFloor = evalStarted(account) ? shiftDateISO(account.eval_start_date!, -1) : null
  // Descending + cap keeps the NEWEST 5000 rows when the account outgrows it
  // (ascending would silently drop today's trades). computeAccountStatus re-sorts.
  // Paged via fetchAll: a plain .limit(5000) stops at PostgREST's 1,000-row cap,
  // which would understate balance/drawdown on a busy account. The query is rebuilt
  // per page (postgrest builders mutate in place), and 'id' is the unique tiebreaker
  // paging needs.
  const [{ data: rawTrades }, { data: rawPayouts }] = await Promise.all([
    fetchAll((from, to) => {
      let q = supabase
        .from('trades')
        .select('date, time, created_at, net_pnl, side, asset_type, entry_price, entry_qty, exit_qty, point_value, mae_price, mfe_price')
        .eq('account_id', account.id)
      if (dateFloor) q = q.gte('date', dateFloor)
      return q
        .order('date', { ascending: false })
        .order('time', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to)
    }, 5000),
    // Paged too (PostgREST's 1,000-row cap), with 'id' as the unique tiebreaker. The
    // cap is generous — there's no realistic payout count anywhere near it.
    fetchAll((from, to) => supabase.from('payouts').select('requested_on, amount').eq('account_id', account.id)
      .in('status', [...PAYOUT_DEDUCTED]).order('requested_on').order('id').range(from, to), 50000),
  ])
  return riskInputsOf(account, rawTrades ?? [], rawPayouts ?? [])
}

const evalStarted = (a: Account) => !!a.eval_start_date && a.eval_start_date <= serverCurrentTradingDate()

// The same from rows already read (by the query above, or by open_page).
export function riskInputsOf(account: Account, rows: RiskTrade[], payouts: PayoutRow[]): RiskInputs {
  return {
    account,
    // Drop the prior day's non-evening trades that the -1-day query floor let through
    // (only that Sunday-evening slice belongs to the eval; everything else on that
    // calendar day predates it).
    trades: evalStarted(account) ? rows.filter(t => tradingDate(t.date, t.time) >= account.eval_start_date!) : rows,
    payouts: payouts.map(p => ({ date: p.requested_on, amount: Number(p.amount) })),
  }
}
