// Market signals (supabase/functions/market-signals): what the weekday-morning check
// decided today, for the banner, and the days a signal fired, for the Calendar's badges.
// The first signal is "quiet overnight": the overnight range is at most 0.6x its
// 20-day average, so a smaller-than-average day is likely.

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from './supabase/fetchAll'
import { sharedCache } from './sharedCache'
import { etCalendarDate } from './risk'
import {
  QUIET_RATIO, QUIET_STATS, quietLines, type SignalRow,
} from '@/supabase/functions/market-signals/signal'

export { QUIET_RATIO, QUIET_STATS, quietLines }
export type { SignalRow }

export const MARKET_SIGNALS_MIGRATION = 'supabase/migrations/20261216000000_market_signals.sql'
export const SIGNAL_COOKIE = 'tj_signal_ok'

export interface TodaySignal extends SignalRow {
  triggered: boolean
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v))

// Postgres numerics come back as strings or numbers depending on the driver path.
export function toSignalRow(r: { trading_day: string; triggered: boolean; value: unknown; baseline: unknown; ratio: unknown; detail: unknown }): TodaySignal {
  const d = (r.detail ?? {}) as { rthAvg?: unknown; typicalRange?: unknown }
  return {
    trading_day: r.trading_day,
    triggered: r.triggered,
    value: num(r.value),
    baseline: num(r.baseline),
    ratio: num(r.ratio),
    detail: {
      rthAvg: d.rthAvg == null ? undefined : num(d.rthAvg),
      typicalRange: d.typicalRange == null ? undefined : num(d.typicalRange),
    },
  }
}

// Today's quiet-overnight result (null before ~9:40 ET, on holidays, or before the
// migration runs).
export async function loadTodaySignal(supabase: SupabaseClient): Promise<TodaySignal | null> {
  const { data, error } = await supabase.from('market_signals')
    .select('trading_day, triggered, value, baseline, ratio, detail')
    .eq('signal', 'quiet_overnight').eq('trading_day', etCalendarDate()).maybeSingle()
  if (error || !data) return null
  return toSignalRow(data)
}

// Shared by every request for 2 minutes (lib/sharedCache): the same for every
// signed-in user and written once a morning. Nothing user-specific goes through here.
export const loadTodaySignalShared = sharedCache(2 * 60_000, loadTodaySignal)

// Every day the quiet-overnight signal fired (live and backfilled from the backtest).
export async function loadQuietDays(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await fetchAll<{ trading_day: string }>((from, to) => supabase.from('market_signals')
    .select('trading_day').eq('signal', 'quiet_overnight').eq('triggered', true)
    .order('trading_day').range(from, to), 20000)
  if (error) return []
  return data.map(r => r.trading_day)
}

export const loadQuietDaysShared = sharedCache(10 * 60_000, loadQuietDays)

// The banner shows on the day itself until the 16:00 ET close.
export function showSignalBanner(s: TodaySignal | null, today: string, etMinutesNow: number): s is TodaySignal {
  return !!s && s.triggered && s.trading_day === today && etMinutesNow < 16 * 60
}

export const signalSignature = (s: SignalRow) => `quiet_overnight:${s.trading_day}`

// Minutes after midnight in New York (the server clock is UTC).
export function etMinutesNow(now: Date = new Date()): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
    .formatToParts(now).map(x => [x.type, x.value]))
  return +p.hour * 60 + +p.minute
}

// The banner's shorter wording (the email has the full version, quietLines).
export function bannerLines(s: SignalRow): { headline: string; summary: string; advice: string } {
  const st = QUIET_STATS
  const typical = s.detail.typicalRange && s.detail.rthAvg
    ? ` A day like this usually reaches about ${Math.round(s.detail.typicalRange)} pts, against a ${Math.round(s.detail.rthAvg)} pt average.`
    : ''
  return {
    headline: 'Quiet overnight on MNQ: a smaller day is likely.',
    summary: `The overnight range was ${Math.round(s.value)} pts, ${s.ratio.toFixed(2)}× its 20-day average. On days like this the session stayed under its average range ${Math.round(st.allPct)}% of the time (${Math.round(st.recentPct)}% in the last 12 months).${typical}`,
    advice: quietLines(s).advice,
  }
}
