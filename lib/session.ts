import { cache } from 'react'
import { createClient } from './supabase/server'
import { accountContext } from './accounts'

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
