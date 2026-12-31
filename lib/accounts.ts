import { cookies } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Account } from './types'
import { hasDueSettings } from './pendingSettings'
import { serverCurrentTradingDate } from './risk'

// The account the app is scoped to, kept in a cookie set by the sidebar switcher.
// 'all' = every account combined. 'lead' = every account combined, with trades a
// copier mirrored onto several accounts counted once (lib/copies).
export const ACCOUNT_COOKIE = 'tj_account'
export type AccountSelection = string | 'all' | 'lead'

// Both combined views ('all' and 'lead') cover every account.
export const isCombined = (sel: AccountSelection) => sel === 'all' || sel === 'lead'

export async function loadAccounts(supabase: SupabaseClient, userId: string): Promise<Account[]> {
  const { data } = await supabase.from('accounts').select('*').eq('user_id', userId).order('sort_order').order('created_at')
  return (data ?? []) as Account[]
}

// The view the cookie asks for, before anyone has checked that the account exists. Null when
// there's no cookie, or it says something that can't be one.
export async function savedSelection(): Promise<AccountSelection | null> {
  const raw = (await cookies()).get(ACCOUNT_COOKIE)?.value ?? ''
  return isCombined(raw) || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(raw) ? raw : null
}

// Cookie value if it names one of the user's accounts (or 'all'); otherwise the
// first active account, so a stale cookie never scopes the app to a deleted account.
export async function getSelectedAccount(accounts: Account[]): Promise<AccountSelection> {
  const saved = await savedSelection()
  if (saved && (isCombined(saved) || accounts.some(a => a.id === saved))) return saved
  return accounts.find(a => a.status === 'active')?.id ?? accounts[0]?.id ?? 'all'
}

// Accounts a page should show: the selected one, or every account for 'all'.
export function selectedAccounts(accounts: Account[], sel: AccountSelection): Account[] {
  return isCombined(sel) ? accounts : accounts.filter(a => a.id === sel)
}

// Restrict a trades query to the selected account (no-op for 'all').
export function scopeToAccount<Q extends { eq: (col: string, val: string) => Q }>(q: Q, sel: AccountSelection): Q {
  return isCombined(sel) ? q : q.eq('account_id', sel)
}

// One call for server pages: accounts + the current selection.
// Scheduled settings changes take effect through apply_due_account_settings. It used
// to run before every page's accounts read — a round trip every page waited on
// (~100 ms on average, seconds under load) that almost never had work to do. Now the
// accounts are read first, and the function runs (followed by a fresh read) only when
// one of them has a change that's due.
// `loaded`: the accounts, when the caller has just read them.
export async function accountContext(supabase: SupabaseClient, userId: string, loaded?: Account[]) {
  let accounts = loaded ?? await loadAccounts(supabase, userId)
  if (hasDueSettings(accounts, serverCurrentTradingDate())) {
    await supabase.rpc('apply_due_account_settings')
    accounts = await loadAccounts(supabase, userId)
  }
  const selection = await getSelectedAccount(accounts)
  return { accounts, selection }
}

// Filter object for a trades query: `.match(accountMatch(sel))` — empty (no filter)
// for 'all', so trades not yet assigned to an account still show in the combined view.
export function accountMatch(sel: AccountSelection): Record<string, string> {
  return isCombined(sel) ? {} : { account_id: sel }
}
