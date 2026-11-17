import { cache } from 'react'
import { createClient } from './supabase/server'
import { accountContext } from './accounts'
import { loadRiskInputs } from './riskInputs'

// Per-request memoization for server components. (app)/layout and every page under
// it each need the user and the account context; without cache() each navigation ran
// the auth call, the apply_due_account_settings RPC and the accounts query twice.
// React's cache() is scoped to a single request, so nothing leaks between users.
//
// cache() keys on its arguments, so the Supabase client is itself cached (no args)
// and obtained INSIDE the other helpers — a fresh client passed in as an argument
// would be a new cache key every call and defeat the dedupe.
export const getServerSupabase = cache(() => createClient())

export const getUser = cache(async () => {
  const supabase = await getServerSupabase()
  const { data: { user } } = await supabase.auth.getUser()
  return user
})

// accountContext() runs the RPC first, then reads accounts — unchanged, just once.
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
