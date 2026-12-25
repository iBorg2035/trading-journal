import { cache } from 'react'
import { loadPlanRules, limitsFor } from './planRules'
import { loadMarketCalendarShared } from './marketCalendarLoad'
import { loadTodaySignalsShared } from './marketSignals'
import { createClient } from './supabase/server'
import { sessionUser } from './supabase/sessionUser'
import { accountContext, isCombined } from './accounts'
import { loadRiskInputs } from './riskInputs'
import { loadBackupStatus } from './backups'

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

// Rules the journal checks (Trading Plan) — the sidebar's session clock and every
// page that flags rule breaks read them.
export const getPlanRules = cache(async (userId: string) => loadPlanRules(await getServerSupabase(), userId))

// The market calendar (releases from market_events; holidays are computed) — the
// layout's alert banner and the pages that split P&L by news day read it. Shared
// across requests for 10 minutes (lib/marketCalendarLoad).
export const getMarketCalendar = cache(async () => loadMarketCalendarShared(await getServerSupabase()))

// Today's market signals (every setup the morning check decided) for the banner,
// Stats and Settings. Shared across requests for 2 minutes (lib/marketSignals).
export const getTodaySignals = cache(async () => loadTodaySignalsShared(await getServerSupabase()))

// How the weekly backup is doing, for the layout's banner and Settings.
export const getBackupStatus = cache(async (userId: string) => loadBackupStatus(await getServerSupabase(), userId))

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
  const supabase = await getServerSupabase()
  return accountContext(supabase, userId)
})

// One account's risk inputs (trades + payouts), cached per request on the account id
// (a stable primitive, unlike the account object) — the layout's risk banner and the
// Risk page load the same inputs, so the second call reuses the first. Looks the
// account up in the cached account context, so results are identical to calling
// loadRiskInputs(supabase, account) directly.
export const getRiskInputs = cache(async (accountId: string) => {
  const [supabase, user] = await Promise.all([getServerSupabase(), getUser()])
  const { accounts } = await getAccountContext(user!.id)
  const account = accounts.find(a => a.id === accountId)
  if (!account) throw new Error(`Unknown account ${accountId}`)
  return loadRiskInputs(supabase, account)
})
