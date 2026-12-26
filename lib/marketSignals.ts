// Market signals (supabase/functions/market-signals): the stat hunt's hits (and picks) that the
// weekday-morning check watches for from 5:00 to 11:00 ET (setups.ts there). What it
// decided today feeds the banner, Stats and Settings; the days each one fired feed the
// Calendar's badges.

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from './supabase/fetchAll'
import { sharedCache } from './sharedCache'
import { etCalendarDate } from './risk'
import { QUIET_RATIO, QUIET_STATS, quietLines } from '@/supabase/functions/market-signals/signal'
import {
  SETUPS, SETUP_IDS, setupMeta, setupLabel, setupLines, notFiredText, pausedReason, SCAN_START, SCAN_END,
  type SetupId, type SetupMeta, type SetupRow,
} from '@/supabase/functions/market-signals/setups'

export { QUIET_RATIO, QUIET_STATS, quietLines, SETUPS, SETUP_IDS, setupMeta, setupLabel, setupLines }
export type { SetupId, SetupMeta, SetupRow }

export const MARKET_SIGNALS_MIGRATION = 'supabase/migrations/20261221000100_market_signals_gap_given_back.sql'
export const SIGNAL_COOKIE = 'tj_signal_ok'

export interface TodaySignal extends SetupRow {
  triggered: boolean
  checkedAt?: string // when the morning check saved it (ISO)
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v))

// A market_signals row. Postgres numerics come back as strings or numbers depending on the driver path.
export interface SignalRow {
  trading_day: string; signal?: string; triggered: boolean; value: unknown; baseline: unknown; ratio: unknown; detail: unknown; created_at?: string
}
export function toSignalRow(r: SignalRow): TodaySignal {
  const detail = { ...((r.detail ?? {}) as TodaySignal['detail']) }
  for (const k of ['rthAvg', 'typicalRange'] as const) if (detail[k] != null) detail[k] = num(detail[k])
  return {
    trading_day: r.trading_day,
    signal: (r.signal ?? 'quiet_overnight') as SetupId,
    triggered: r.triggered,
    ...(r.created_at ? { checkedAt: r.created_at } : {}),
    value: num(r.value),
    baseline: num(r.baseline),
    ratio: num(r.ratio),
    detail,
  }
}

// Today's decisions so far, one per setup at most (empty before 5:00 ET, on holidays,
// or before the migration runs).
export async function loadTodaySignals(supabase: SupabaseClient): Promise<TodaySignal[]> {
  const { data, error } = await supabase.from('market_signals')
    .select('trading_day, signal, triggered, value, baseline, ratio, detail, created_at')
    .eq('trading_day', etCalendarDate())
  if (error || !data) return []
  return data.map(toSignalRow)
}

// Shared by every request for 2 minutes (lib/sharedCache): the same for every
// signed-in user. Nothing user-specific goes through here.
export const loadTodaySignalsShared = sharedCache(2 * 60_000, loadTodaySignals)

// The days each setup fired (live, plus the quiet overnight's backtest backfill), for
// the Calendar: { 'YYYY-MM-DD': ['quiet_overnight', ...] }.
export async function loadSignalDays(supabase: SupabaseClient): Promise<Record<string, SetupId[]>> {
  const { data, error } = await fetchAll<{ trading_day: string; signal: string }>((from, to) => supabase.from('market_signals')
    .select('trading_day, signal').eq('triggered', true)
    .order('trading_day').order('signal').range(from, to), 20000)
  if (error) return {}
  const out: Record<string, SetupId[]> = {}
  for (const r of data) (out[r.trading_day] ??= []).push(r.signal as SetupId)
  return out
}

export const loadSignalDaysShared = sharedCache(10 * 60_000, loadSignalDays)

// Minutes after midnight in New York (the server clock is UTC).
export function etMinutesNow(now: Date = new Date()): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
    .formatToParts(now).map(x => [x.type, x.value]))
  return +p.hour * 60 + +p.minute
}

const order = (a: TodaySignal, b: TodaySignal) => SETUP_IDS.indexOf(a.signal) - SETUP_IDS.indexOf(b.signal)

// The banner shows what fired today, on the day itself, until the 16:00 ET close.
export function bannerSignals(rows: TodaySignal[], today: string, etMinutes: number): TodaySignal[] {
  if (etMinutes >= 16 * 60) return []
  return rows.filter(s => s.triggered && s.trading_day === today).sort(order)
}

// Dismissing hides the banner until something else fires that day.
export const signalSignature = (rows: TodaySignal[]) =>
  rows.length ? `${rows[0].trading_day}:${rows.map(r => r.signal).sort().join(',')}` : ''

// The banner's wording for one signal (the email has the full version, setupLines).
export function bannerLines(s: TodaySignal): { headline: string; summary: string; advice: string } {
  if (s.signal === 'quiet_overnight') {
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
  const l = setupLines(s)
  return { headline: `${l.headline}.`, summary: l.facts.join(' '), advice: l.advice }
}

export interface SetupStatus {
  id: SetupId
  meta: SetupMeta
  state: 'fired' | 'not' | 'waiting' | 'none'
  text: string
}

const etClock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })

// Each setup's state today, in words, for Stats and Settings. The banner only shows
// what fired, so this is where "checked, not today" is visible.
export function setupStatuses(rows: TodaySignal[], now: Date = new Date()): SetupStatus[] {
  const today = etCalendarDate(now)
  const mins = etMinutesNow(now)
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay()
  return SETUPS.map(meta => {
    const s = rows.find(r => r.signal === meta.id && r.trading_day === today)
    const at = s?.checkedAt ? ` at ${etClock(s.checkedAt)} ET` : ''
    if (s?.triggered) return { id: meta.id, meta, state: 'fired', text: `Fired today${at}. ${setupLines(s).facts[0]}` }
    if (s) return { id: meta.id, meta, state: 'not', text: `Checked today${at}: not today (${notFiredText(s)}).` }
    if (dow === 0 || dow === 6) return { id: meta.id, meta, state: 'none', text: 'No checks on weekends.' }
    const paused = pausedReason(meta.id, today)
    if (paused) return { id: meta.id, meta, state: 'none', text: `${paused[0].toUpperCase()}${paused.slice(1)}.` }
    if (mins <= SCAN_END + 15) return { id: meta.id, meta, state: 'waiting', text: `Not decided yet: checked ${meta.when}.` }
    return { id: meta.id, meta, state: 'none', text: 'No check recorded today (market holiday or missing data).' }
  })
}

// One line for the whole morning check.
export function signalsSummary(rows: TodaySignal[], now: Date = new Date()): string {
  const st = setupStatuses(rows, now)
  const fired = st.filter(s => s.state === 'fired')
  const decided = st.filter(s => s.state === 'fired' || s.state === 'not').length
  const dow = new Date(`${etCalendarDate(now)}T12:00:00Z`).getUTCDay()
  const checks = `Checked every 15 minutes, ${fmtMin(SCAN_START)}–${fmtMin(SCAN_END)} ET on weekdays.`
  if (dow === 0 || dow === 6) return `${checks} No checks on weekends.`
  const paused = SETUPS.filter(m => pausedReason(m.id, etCalendarDate(now))).length
  const when = paused ? `${checks} ${paused} are paused while MNQ switches contracts.` : checks
  const list = fired.map(s => {
    const r = rows.find(x => x.signal === s.id)
    return `${s.meta.badge}${r?.checkedAt ? ` (${etClock(r.checkedAt)})` : ''}`
  }).join(', ')
  if (fired.length) return `Fired today: ${list}. ${decided} of ${st.length} decided so far. ${when}`
  if (decided) return `Nothing has fired today; ${decided} of ${st.length} decided so far. ${when}`
  if (etMinutesNow(now) < SCAN_START) return `Today's checks start at 5:00 ET. ${when}`
  if (etMinutesNow(now) <= SCAN_END + 15) return `Nothing decided yet today. ${when}`
  return `No checks recorded today (market holiday or missing data). ${when}`
}

const fmtMin = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
