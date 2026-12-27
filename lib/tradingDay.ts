// Trading days and plain dates. Kept on its own, with no imports, because the online
// function that writes the rules check (supabase/functions/rules-report) uses it too.

// Futures trade on a session that starts at 6pm (Globex open), not local midnight.
// A trade timestamped 18:00 or later belongs to the FOLLOWING calendar day's trading
// day, so a Sunday-evening loss counts toward Monday's daily limit / EOD bucket,
// not Sunday's. Trades with no time are assumed already dated to their trading day.
export function tradingDate(date: string, time: string | null): string {
  if (!time) return date
  const h = parseInt(time.slice(0, 2), 10)
  if (!Number.isFinite(h) || h < 18) return date
  return shiftDateISO(date, 1)
}

// Add/subtract whole days from an ISO date string using UTC-safe arithmetic — avoids
// any dependency on the server process's local timezone (unlike `new Date(iso)` +
// `.setDate()` + `.getFullYear()`, which read back through the local zone).
export function shiftDateISO(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

// Strict YYYY-MM-DD that is a real date (2026-02-30 is rejected).
export function isISODate(s: string | null | undefined): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}
