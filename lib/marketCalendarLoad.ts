// Server side of the market calendar: market_events + market_calendar_syncs →
// a MarketCalendar (lib/marketCalendar), plus how fresh it is. Until the migration
// runs (or before the first sync) it's the hand-entered list.

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from './supabase/fetchAll'
import { buildCalendar, STATIC_CALENDAR, type EventRow, type MarketCalendar, type SyncRow } from './marketCalendar'

export const MARKET_CALENDAR_MIGRATION = 'supabase/migrations/20261202100000_market_calendar.sql'

// The calendar updates twice a day; this long without a successful update means the
// sync is broken and upcoming releases may be missing.
export const STALE_AFTER_MS = 2 * 24 * 60 * 60 * 1000

export interface CalendarHealth {
  live: boolean                 // read from the table (false: the hand-entered fallback)
  lastSync: string | null       // last successful weekly update (ISO)
  lastError: { at: string; detail: string | null } | null // a failure since then
  stale: boolean                // live, but no successful update for STALE_AFTER_MS
}

export async function loadMarketCalendar(supabase: SupabaseClient): Promise<{ calendar: MarketCalendar; health: CalendarHealth }> {
  const [events, syncs, failed] = await Promise.all([
    fetchAll<EventRow>((from, to) => supabase.from('market_events')
      .select('source, date, time, kind, name').order('date').order('id').range(from, to), 20000),
    fetchAll<SyncRow>((from, to) => supabase.from('market_calendar_syncs')
      .select('source, covered_from, covered_to, ran_at').eq('status', 'ok').order('id').range(from, to), 20000),
    supabase.from('market_calendar_syncs').select('ran_at, detail')
      .eq('source', 'forexfactory').eq('status', 'error').order('ran_at', { ascending: false }).limit(1),
  ])
  if (events.error || syncs.error || events.data.length === 0) {
    return { calendar: STATIC_CALENDAR, health: { live: false, lastSync: null, lastError: null, stale: false } }
  }
  const calendar = buildCalendar(events.data, syncs.data)
  const err = failed.data?.[0] as { ran_at: string; detail: string | null } | undefined
  return {
    calendar,
    health: {
      live: true,
      lastSync: calendar.syncedAt,
      lastError: err && (!calendar.syncedAt || err.ran_at > calendar.syncedAt) ? { at: err.ran_at, detail: err.detail } : null,
      stale: !calendar.syncedAt || Date.now() - Date.parse(calendar.syncedAt) > STALE_AFTER_MS,
    },
  }
}
