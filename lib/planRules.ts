// Rules the journal checks on every logged trade — an "automator" for a journal:
// nothing is blocked (the journal never touches orders), trades that broke a rule
// are flagged afterwards, with what they cost. Two kinds of rule:
//   • plan rules (Trading Plan; table trading_plan): sessions you don't trade, max
//     trades a day, stop after N losses in a row, max loss per trade, wait N minutes
//     after a loss, entry window, hours to skip inside it, flat by a set time. Checked
//     from `rules_from` on, so adding a rule today doesn't turn old trades into "breaks".
//   • account limits (Settings; table accounts): daily loss limit and max contracts,
//     limits you already set — checked on every trade.
// Pure: the pages, the Trading Plan editor and the AI coach all share it.

import type { SupabaseClient } from '@supabase/supabase-js'
import { walkSequence, type SequenceTrade } from './sequence.ts'
import { SESSIONS, sessionFor, sessionLabel } from './sessions.ts'
import { isISODate, tradingDate } from './tradingDay.ts'

export const PLAN_RULES_MIGRATION = 'supabase/migrations/20261202000000_plan_rule_checks.sql'
// Max loss per trade, wait after a loss, entry window.
export const PLAN_RULES_2_MIGRATION = 'supabase/migrations/20261214000000_plan_rule_checks_2.sql'

export interface PlanRules {
  blocked_sessions: string[]
  max_trades_per_day: number | null
  max_losses_in_row: number | null
  rules_from: string | null // trading day the plan rules apply from; null = all trades
  max_loss_per_trade: number | null // $; a closed trade that lost more broke it
  reentry_minutes: number | null    // wait this long after a losing trade closes
  entry_start: string | null        // 'HH:MM' ET; entries outside [start, end) broke it
  entry_end: string | null          // (wraps past midnight when end < start)
  skip_start: string | null         // 'HH:MM' ET; entries inside [start, end) broke it
  skip_end: string | null
  flat_by: string | null            // 'HH:MM' ET; a trade still open then broke it
}

export interface AccountLimits {
  daily_loss_limit: number | null
  max_contracts: number | null
}
export type LimitsByAccount = Record<string, AccountLimits>

export type RuleKey = 'session' | 'trades_per_day' | 'losses_in_row' | 'daily_loss' | 'contracts' | 'max_loss' | 'reentry' | 'entry_window' | 'skip_hours' | 'flat_by'
export const RULE_KEYS: RuleKey[] = ['session', 'trades_per_day', 'losses_in_row', 'daily_loss', 'contracts', 'max_loss', 'reentry', 'entry_window', 'skip_hours', 'flat_by']
export const RULE_LABEL: Record<RuleKey, string> = {
  session: "In a session you don't trade",
  trades_per_day: 'Over your max trades a day',
  losses_in_row: 'After your max losses in a row',
  daily_loss: 'After your daily loss limit',
  contracts: 'Over your max contracts',
  max_loss: 'Lost more than your max loss per trade',
  reentry: 'New trade too soon after a loss',
  entry_window: 'Outside your entry window',
  skip_hours: 'In the hours you skip',
  flat_by: 'Still open past your flat-by time',
}

// The Trades page "Rules" filter (also ?rule= in its URL).
export type RuleFilter = '' | 'any' | 'none' | RuleKey
export const parseRuleFilter = (v: unknown): RuleFilter =>
  v === 'any' || v === 'none' || RULE_KEYS.includes(v as RuleKey) ? (v as RuleFilter) : ''
// `found`: the trade's breaks (checkRules); `closed`: it has a result (open trades aren't checked).
export function matchesRuleFilter(found: RuleBreak[] | undefined, closed: boolean, f: RuleFilter): boolean {
  if (!f) return true
  if (f === 'none') return closed && !found
  if (f === 'any') return !!found
  return !!found?.some(b => b.key === f)
}

export interface RuleTrade extends SequenceTrade {
  session?: string | null
  entry_qty?: number | null
  exit_qty?: number | null
}

export interface RuleBreak {
  key: RuleKey
  detail: string // e.g. "Trade #6 of the day (max 5)"
}

// What the pages check trades against: the plan rules and the account limits in view.
export interface RuleCheck {
  rules: PlanRules | null
  limits: LimitsByAccount
}

const positiveInt = (v: unknown): number | null => {
  const n = Number(v)
  return v != null && v !== '' && Number.isInteger(n) && n > 0 ? n : null
}
const positiveMoney = (v: unknown): number | null => {
  const n = Number(v)
  return v != null && v !== '' && Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null
}
// '05:00', '05:00:00' → '05:00'; anything else → null.
export const parseHHMM = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  const m = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(v.trim())
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1]}:${m[2]}` : null
}
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
// Is an ET clock time inside [start, end)? Wraps past midnight when end < start.
export function inEntryWindow(time: string, start: string, end: string): boolean {
  const x = minutesOf(time), a = minutesOf(start), b = minutesOf(end)
  return a < b ? x >= a && x < b : x >= a || x < b
}
// Was a trade opened at `entry` and closed at `exit` still open past the next `by`? Closing
// within that minute is in time. All ET clock times; an earlier one is after midnight.
export function openAt(entry: string, exit: string, by: string): boolean {
  const from = minutesOf(entry), after = (hhmm: string) => (minutesOf(hhmm) - from + 1440) % 1440
  return after(by) > 0 && after(exit) > after(by)
}
export const fmt12 = (hhmm: string) => {
  const h = Number(hhmm.slice(0, 2)), m = hhmm.slice(3, 5)
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'AM' : 'PM'}`
}
export const entryWindowLabel = (start: string, end: string) => `${fmt12(start)}–${fmt12(end)} ET`
const SESSION_VALUES = new Set<string>(SESSIONS.map(s => s.value))

// A trading_plan row (or anything shaped like one) → clean rules.
export function parsePlanRules(row: Record<string, unknown> | null | undefined): PlanRules {
  const blocked = Array.isArray(row?.blocked_sessions) ? row.blocked_sessions : []
  const from = row?.rules_from
  const start = parseHHMM(row?.entry_start), end = parseHHMM(row?.entry_end)
  const window = start && end && start !== end // both, or neither
  const skipStart = parseHHMM(row?.skip_start), skipEnd = parseHHMM(row?.skip_end)
  const skip = skipStart && skipEnd && skipStart !== skipEnd
  return {
    blocked_sessions: [...new Set(blocked.filter((s): s is string => typeof s === 'string' && SESSION_VALUES.has(s)))],
    max_trades_per_day: positiveInt(row?.max_trades_per_day),
    max_losses_in_row: positiveInt(row?.max_losses_in_row),
    rules_from: typeof from === 'string' && isISODate(from) ? from : null,
    max_loss_per_trade: positiveMoney(row?.max_loss_per_trade),
    reentry_minutes: positiveInt(row?.reentry_minutes),
    entry_start: window ? start : null,
    entry_end: window ? end : null,
    skip_start: skip ? skipStart : null,
    skip_end: skip ? skipEnd : null,
    flat_by: parseHHMM(row?.flat_by),
  }
}

// The plan's max loss per trade on a trading day: null when there isn't one, or on a
// day before the rules start (rules_from), as in checkRules.
export const maxLossOn = (rules: PlanRules | null | undefined, day: string): number | null =>
  rules && (!rules.rules_from || day >= rules.rules_from) ? rules.max_loss_per_trade : null

export const hasPlanRules = (r: PlanRules | null | undefined): r is PlanRules =>
  !!r && (r.blocked_sessions.length > 0 || r.max_trades_per_day != null || r.max_losses_in_row != null
    || r.max_loss_per_trade != null || r.reentry_minutes != null || r.entry_start != null || r.skip_start != null || r.flat_by != null)

export function limitsFor(accounts: { id: string; daily_loss_limit: number | null; max_contracts: number | null }[]): LimitsByAccount {
  return Object.fromEntries(accounts.map(a => [a.id, {
    daily_loss_limit: a.daily_loss_limit != null && Number(a.daily_loss_limit) > 0 ? Number(a.daily_loss_limit) : null,
    max_contracts: a.max_contracts != null && Number(a.max_contracts) > 0 ? Number(a.max_contracts) : null,
  }]))
}

const money = (n: number) => `${n < 0 ? '−' : ''}$${Math.round(Math.abs(n)).toLocaleString('en-US')}`

// The rules being checked, in a few words each (card footers, the coach).
export function describeRules(rules: PlanRules | null, limits: LimitsByAccount): string[] {
  const out: string[] = []
  if (rules?.blocked_sessions.length) out.push(`no ${rules.blocked_sessions.map(sessionLabel).join(' / ')} session trades`)
  if (rules?.max_trades_per_day != null) out.push(`max ${rules.max_trades_per_day} trades a day`)
  if (rules?.max_losses_in_row != null) out.push(`stop after ${rules.max_losses_in_row} losses in a row`)
  if (rules?.max_loss_per_trade != null) out.push(`max ${money(rules.max_loss_per_trade)} loss a trade`)
  if (rules?.reentry_minutes != null) out.push(`wait ${rules.reentry_minutes} min after a loss`)
  if (rules?.entry_start && rules.entry_end) out.push(`entries ${entryWindowLabel(rules.entry_start, rules.entry_end)} only`)
  if (rules?.skip_start && rules.skip_end) out.push(`no entries ${entryWindowLabel(rules.skip_start, rules.skip_end)}`)
  if (rules?.flat_by) out.push(`flat by ${fmt12(rules.flat_by)} ET`)
  const all = Object.values(limits)
  if (all.some(l => l.daily_loss_limit != null)) out.push('daily loss limit')
  if (all.some(l => l.max_contracts != null)) out.push('max contracts')
  return out
}

// Every closed trade that broke a rule → what it broke. Run it on ALL the loaded
// trades (a day's trade count, loss streak and running P&L need the whole day), then
// filter. Sequences are per account and trading day, as in lib/behavior — or one
// shared sequence in the copies-once view (lib/copies sequence_key).
export function checkRules<T extends RuleTrade>(trades: T[], rules: PlanRules | null, limits: LimitsByAccount): Map<T, RuleBreak[]> {
  const out = new Map<T, RuleBreak[]>()
  const blocked = new Set(rules?.blocked_sessions ?? [])
  walkSequence(trades, (t, { n, streak, lossGap, dayPnl }) => {
    const found: RuleBreak[] = []
    if (rules && (!rules.rules_from || tradingDate(t.date, t.time) >= rules.rules_from)) {
      const s = t.session || sessionFor(t.time, t.date)
      if (s && blocked.has(s)) found.push({ key: 'session', detail: `${sessionLabel(s)} session` })
      if (rules.max_trades_per_day != null && n > rules.max_trades_per_day) {
        found.push({ key: 'trades_per_day', detail: `Trade #${n} of the day (max ${rules.max_trades_per_day})` })
      }
      if (rules.max_losses_in_row != null && -streak >= rules.max_losses_in_row) {
        found.push({ key: 'losses_in_row', detail: `After ${-streak} losses in a row (stop at ${rules.max_losses_in_row})` })
      }
      if (rules.max_loss_per_trade != null && (t.net_pnl as number) < -rules.max_loss_per_trade) {
        found.push({ key: 'max_loss', detail: `Lost ${money(-(t.net_pnl as number))} (max ${money(rules.max_loss_per_trade)})` })
      }
      if (rules.reentry_minutes != null && lossGap != null && lossGap < rules.reentry_minutes) {
        const m = Math.floor(lossGap)
        found.push({ key: 'reentry', detail: `Opened ${m < 1 ? 'under a minute' : `${m} min`} after a loss (wait ${rules.reentry_minutes})` })
      }
      const at = parseHHMM(t.time?.slice(0, 5))
      if (rules.entry_start && rules.entry_end && at && !inEntryWindow(at, rules.entry_start, rules.entry_end)) {
        found.push({ key: 'entry_window', detail: `Opened ${fmt12(at)} (window ${entryWindowLabel(rules.entry_start, rules.entry_end)})` })
      }
      if (rules.skip_start && rules.skip_end && at && inEntryWindow(at, rules.skip_start, rules.skip_end)) {
        found.push({ key: 'skip_hours', detail: `Opened ${fmt12(at)} (you skip ${entryWindowLabel(rules.skip_start, rules.skip_end)})` })
      }
      const closed = parseHHMM(t.exit_time)
      if (rules.flat_by && at && closed && openAt(at, closed, rules.flat_by)) {
        found.push({ key: 'flat_by', detail: `Closed ${fmt12(closed)} (flat by ${fmt12(rules.flat_by)} ET)` })
      }
    }
    const limit = t.account_id ? limits[t.account_id] : undefined
    if (limit?.daily_loss_limit != null && dayPnl <= -limit.daily_loss_limit) {
      found.push({ key: 'daily_loss', detail: `Day already at ${money(dayPnl)}, past your ${money(-limit.daily_loss_limit)} limit` })
    }
    const qty = Math.max(Number(t.entry_qty) || 0, Number(t.exit_qty) || 0)
    if (limit?.max_contracts != null && qty > limit.max_contracts) {
      found.push({ key: 'contracts', detail: `${qty} contracts (max ${limit.max_contracts})` })
    }
    if (found.length) out.set(t, found)
  })
  return out
}

export interface RuleBreakRow {
  key: RuleKey
  label: string
  trades: number
  netPnl: number
}

export interface RuleBreakSummary {
  checked: number // closed trades in view
  trades: number  // ...that broke at least one rule
  netPnl: number  // their combined net P&L
  byRule: RuleBreakRow[] // costliest first; a trade breaking two rules counts in both
}

const cents = (n: number) => Math.round(n * 100) / 100

// The breaks among `trades` (usually a filtered view of the trades checkRules saw).
export function summarizeBreaks<T extends RuleTrade>(trades: T[], breaks: Map<T, RuleBreak[]>): RuleBreakSummary {
  let checked = 0, count = 0, net = 0
  const by = new Map<RuleKey, { trades: number; netPnl: number }>()
  for (const t of trades) {
    if (t.net_pnl == null) continue
    checked++
    const found = breaks.get(t)
    if (!found) continue
    count++
    net += t.net_pnl
    for (const key of new Set(found.map(b => b.key))) {
      const row = by.get(key) ?? { trades: 0, netPnl: 0 }
      row.trades++
      row.netPnl += t.net_pnl
      by.set(key, row)
    }
  }
  const byRule = [...by.entries()]
    .map(([key, r]) => ({ key, label: RULE_LABEL[key], trades: r.trades, netPnl: cents(r.netPnl) }))
    .sort((a, b) => a.netPnl - b.netPnl || b.trades - a.trades)
  return { checked, trades: count, netPnl: cents(net), byRule }
}

// Before the migration runs, selecting the new columns fails with "column … does not exist".
export const isMissingPlanRuleColumns = (msg: string | null | undefined) =>
  !!msg && /blocked_sessions|max_trades_per_day|max_losses_in_row|rules_from|max_loss_per_trade|reentry_minutes|entry_start|entry_end|skip_start|skip_end|flat_by/.test(msg)
  && /column|schema cache|does not exist|42703|PGRST204/i.test(msg)

export interface LoadedPlanRules {
  rules: PlanRules | null // null: none saved yet (or not available)
  unavailable: boolean    // the migration hasn't run
  extrasUnavailable: boolean // the second migration (max loss, wait, window) hasn't run
  error: string | null
}

export async function loadPlanRules(supabase: SupabaseClient, userId: string): Promise<LoadedPlanRules> {
  // '*' rather than a column list: before a migration runs its columns are simply
  // absent from the row, so the rules that do exist keep working.
  const { data, error } = await supabase
    .from('trading_plan')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) {
    return isMissingPlanRuleColumns(error.message)
      ? { rules: null, unavailable: true, extrasUnavailable: true, error: null }
      : { rules: null, unavailable: false, extrasUnavailable: false, error: error.message }
  }
  return planRulesOf(data)
}

// What a saved trading_plan row means (null: none saved yet).
export function planRulesOf(row: Record<string, unknown> | null): LoadedPlanRules {
  if (row && !('blocked_sessions' in row)) return { rules: null, unavailable: true, extrasUnavailable: true, error: null }
  return {
    rules: row ? parsePlanRules(row) : null,
    unavailable: false,
    extrasUnavailable: !!row && !('max_loss_per_trade' in row),
    error: null,
  }
}
