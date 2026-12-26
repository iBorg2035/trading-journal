// Server side of the market calendar: market_events + market_calendar_syncs →
// a MarketCalendar (lib/marketCalendar), plus how fresh it is. Until the migration
// runs (or before the first sync) it's the hand-entered list.

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from './supabase/fetchAll'
import { sharedCache } from './sharedCache'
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
  return calendarOf(events.error || syncs.error ? [] : events.data, syncs.data, failed.data?.[0] ?? null)
}

// `failed`: the newest weekly update that failed. No events: the hand-entered list.
export function calendarOf(events: EventRow[], syncs: SyncRow[], err: { ran_at: string; detail: string | null } | null): { calendar: MarketCalendar; health: CalendarHealth } {
  if (events.length === 0) {
    return { calendar: STATIC_CALENDAR, health: { live: false, lastSync: null, lastError: null, stale: false } }
  }
  const calendar = buildCalendar(events, syncs)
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

// The same, shared by every request this server instance handles for 10 minutes
// (lib/sharedCache): the calendar is identical for every signed-in user (RLS lets any
// of them read it) and is only written by the twice-daily sync function, so pages stop
// re-reading three tables on every view. The hand-entered fallback (a read error) is
// not kept, so the next request reads the table again.
export const loadMarketCalendarShared = sharedCache(10 * 60_000, loadMarketCalendar, r => r.health.live)
