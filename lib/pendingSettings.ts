import type { Account } from './types'

// True when an account has a scheduled settings change (Settings → "takes effect on")
// whose day has come — the only time apply_due_account_settings has anything to do.
// `today` is the current trading day (ET, rolls at 18:00), the same day the SQL
// function compares against (public.current_trading_date()).
export function hasDueSettings(accounts: Pick<Account, 'pending_effective_date'>[], today: string): boolean {
  return accounts.some(a => !!a.pending_effective_date && a.pending_effective_date <= today)
}
