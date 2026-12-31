import { cache } from 'react'
import { redirect } from 'next/navigation'
import { loadPlanRules, limitsFor, planRulesOf } from './planRules'
import { calendarOf, loadMarketCalendarShared } from './marketCalendarLoad'
import { loadSignalDaysShared, loadTodaySignalsShared, toSignalRow } from './marketSignals'
import { loadMarketCapture } from './marketCapture'
import { createClient } from './supabase/server'
import { sessionUser } from './supabase/sessionUser'
import { accountContext, isCombined, savedSelection, type AccountSelection } from './accounts'
import { loadRiskInputs, riskInputsOf } from './riskInputs'
import { backupStatusOf, loadBackupStatus } from './backups'
import { loadOpenPage } from './openPage'
import { readOwner } from './owner'

// Per-request memoization for server components. (app)/layout and every page under
// it each need the user and the account context; without cache() each navigation ran
// the auth check and the accounts query twice.
// React's cache() is scoped to a single request, so nothing leaks between users.
//
// cache() keys on its arguments, so the Supabase client is itself cached (no args)
// and obtained INSIDE the other helpers — a fresh client passed in as an argument
// would be a new cache key every call and defeat the dedupe.
export const getServerSupabase = cache(() => createClient())

// { id, email } of the signed-in user, verified locally from the session token
// (lib/supabase/sessionUser) rather than asking Supabase Auth on every request.
export const getUser = cache(async () => sessionUser(await getServerSupabase()))

// Everything below comes out of this one read (lib/openPage), shared by the layout and the
// page. When it isn't available each helper reads its own part instead.
const getOpenPage = cache(async () => loadOpenPage(await getServerSupabase()))

// Is this the owner (lib/owner)? Null: couldn't tell. Links and cards are left out only on a
// clear no; the pages and routes behind them ask for a clear yes.
export const getOwner = cache(async (): Promise<boolean | null> => {
  const page = await getOpenPage()
  return page?.owner ?? readOwner(await getServerSupabase())
})

// The first line of a page that's only the owner's. Everyone else goes to their Dashboard.
export async function ownerPage(): Promise<void> {
  const owner = await getOwner()
  if (owner === null) throw new Error('Couldn’t tell whose journal this is') // "try again", not sent away
  if (!owner) redirect('/dashboard')
}

// Rules the journal checks (Trading Plan) — the sidebar's session clock and every
// page that flags rule breaks read them.
export const getPlanRules = cache(async (userId: string) => {
  const page = await getOpenPage()
  return page ? planRulesOf(page.plan) : loadPlanRules(await getServerSupabase(), userId)
})

// The market calendar (releases from market_events; holidays are computed) — the
// layout's alert banner and the pages that split P&L by news day read it.
export const getMarketCalendar = cache(async () => {
  const page = await getOpenPage()
  return page ? calendarOf(page.calendar.events, page.calendar.syncs, page.calendar.failed) : loadMarketCalendarShared(await getServerSupabase())
})

// Today's market signals (every setup the morning check decided) for the banner,
// Stats and Settings. Only the owner has any, here and below.
export const getTodaySignals = cache(async () => {
  const page = await getOpenPage()
  if (page) return page.signals.map(toSignalRow)
  return await getOwner() ? loadTodaySignalsShared(await getServerSupabase()) : []
})

// The days each signal fired, for the Calendar's badges.
export const getSignalDays = cache(async () => (await getOwner() ? loadSignalDaysShared(await getServerSupabase()) : {}))

// How the evening price capture is doing, for the layout's banner.
export const getMarketCapture = cache(async () => {
  if (!await getOwner()) return null
  const page = await getOpenPage()
  return page ? page.capture : loadMarketCapture(await getServerSupabase())
})

// How the weekly backup is doing, for the layout's banner and Settings.
export const getBackupStatus = cache(async (userId: string) => {
  const page = await getOpenPage()
  return page ? backupStatusOf(true, page.backup) : loadBackupStatus(await getServerSupabase(), userId)
})

// The profit goals saved for one sidebar view (Dashboard).
export const getGoals = cache(async (userId: string, scope: string) => {
  const page = await getOpenPage()
  if (page) return { data: page.goals.filter(g => g.scope === scope), error: null }
  return (await getServerSupabase()).from('trading_goals').select('period, profit_target, loss_limit').eq('user_id', userId).eq('scope', scope)
})

// What the trade plan card checks its levels against (planRisk's limitsFrom): the accounts'
// daily limits, the plan's max loss per trade and the sizes traded lately. Null: unread.
export const getTradeLimits = cache(async (userId: string) => {
  const [page, { accounts }, plan] = await Promise.all([getOpenPage(), getAccountContext(userId), getPlanRules(userId)])
  const sizes = page ? page.sizes : (await (await getServerSupabase()).from('trades').select('symbol, entry_qty').eq('user_id', userId)
    .order('date', { ascending: false }).order('time', { ascending: false }).limit(30)).data
  return plan.error || !sizes ? null : {
    accounts: accounts.map(({ status, daily_loss_limit, pending_changes, pending_effective_date }) => ({ status, daily_loss_limit, pending_changes, pending_effective_date })),
    plan: plan.rules && { max_loss_per_trade: plan.rules.max_loss_per_trade, rules_from: plan.rules.rules_from },
    trades: sizes,
  }
})

// The plan rules plus the limits of the accounts in view (every account in the
// combined views, whose trades span them all) — what checkRules needs.
export const getRuleCheck = cache(async (userId: string) => {
  const [{ accounts, selection }, plan] = await Promise.all([getAccountContext(userId), getPlanRules(userId)])
  const inView = isCombined(selection) ? accounts : accounts.filter(a => a.id === selection)
  return { rules: plan.rules, limits: limitsFor(inView) }
})

// accountContext() reads the accounts (applying a scheduled settings change first
// when one is due) — once per request.
export const getAccountContext = cache(async (userId: string) => {
  const [supabase, page] = await Promise.all([getServerSupabase(), getOpenPage()])
  return accountContext(supabase, userId, page?.accounts)
})

// What a page reads for the account view picked in the sidebar. The view's cookie is there from
// the start, so this begins at once instead of after the accounts are in. They're only needed to
// see that a saved account is gone; then it's read again, for the view the app falls back to.
export async function readForView<T>(userId: string, read: (selection: AccountSelection) => Promise<T>): Promise<{ selection: AccountSelection; data: T }> {
  const saved = await savedSelection()
  if (!saved) {
    const { selection } = await getAccountContext(userId)
    return { selection, data: await read(selection) }
  }
  const early = read(saved)
  if (isCombined(saved)) return { selection: saved, data: await early } // covers whatever accounts there are
  const [{ selection }, data] = await Promise.all([getAccountContext(userId), early])
  return selection === saved ? { selection, data } : { selection, data: await read(selection) }
}

// One account's risk inputs (trades + payouts), cached per request on the account id
// (a stable primitive, unlike the account object) — the layout's risk banner and the
// Risk page load the same inputs, so the second call reuses the first. Looks the
// account up in the cached account context, so results are identical to calling
// loadRiskInputs(supabase, account) directly. Only active accounts are in the one read.
export const getRiskInputs = cache(async (accountId: string) => {
  const [supabase, user, page] = await Promise.all([getServerSupabase(), getUser(), getOpenPage()])
  const { accounts } = await getAccountContext(user!.id)
  const account = accounts.find(a => a.id === accountId)
  if (!account) throw new Error(`Unknown account ${accountId}`)
  const rows = page?.risk[accountId]
  return rows ? riskInputsOf(account, rows.trades, rows.payouts) : loadRiskInputs(supabase, account)
})
