// Eval/account expiry warnings. Pure (no clock, no Supabase) so it's unit-testable;
// the caller passes "today" as an ET date (the ET calendar date on the server).

export const EXPIRY_WARN_DAYS = 7

// Whole days from `today` to `expiresOn` (both YYYY-MM-DD): 0 = expires today,
// negative = already past. UTC midnight arithmetic, so no timezone/DST drift.
export function daysUntil(expiresOn: string, today: string): number {
  return Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000)
}

export interface ExpiryWarning { id: string; name: string; expiresOn: string; daysLeft: number }

// Active accounts with an expiry within `withinDays` (or already past), soonest first.
export function expiryWarnings(
  accounts: { id: string; name: string; status: string; expires_on: string | null }[],
  today: string,
  withinDays = EXPIRY_WARN_DAYS,
): ExpiryWarning[] {
  return accounts
    .filter(a => a.status === 'active' && a.expires_on)
    .map(a => ({ id: a.id, name: a.name, expiresOn: a.expires_on!, daysLeft: daysUntil(a.expires_on!, today) }))
    .filter(w => w.daysLeft <= withinDays)
    .sort((a, b) => a.daysLeft - b.daysLeft)
}

// Banner text for one warning.
export function expiryText(w: ExpiryWarning): string {
  if (w.daysLeft < 0) return `${w.name} expired ${-w.daysLeft} day${w.daysLeft === -1 ? '' : 's'} ago (${w.expiresOn}).`
  if (w.daysLeft === 0) return `${w.name} expires today (${w.expiresOn}).`
  return `${w.name} expires in ${w.daysLeft} day${w.daysLeft === 1 ? '' : 's'} (${w.expiresOn}).`
}
