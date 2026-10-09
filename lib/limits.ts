import type { SettingsHistoryRow } from './types'

// Display names / formatting for the account-settings fields the history logs.
export const LIMIT_LABELS: Record<string, string> = {
  daily_loss_limit: 'Daily loss limit',
  risk_per_trade_pct: 'Risk per trade',
  max_contracts: 'Max contracts',
  starting_balance: 'Starting balance',
  trailing_drawdown: 'Trailing drawdown',
  daily_profit_target: 'Daily profit target',
  prop_firm: 'Prop firm',
  trailing_mode: 'Trailing mode',
}

export function formatLimit(field: string, v: string | number | null | undefined, startingBalance?: number): string {
  if (v == null || v === '') return field === 'daily_loss_limit' || field === 'max_contracts' ? 'none' : '—'
  const n = typeof v === 'number' ? v : Number(v)
  if (field === 'risk_per_trade_pct' && Number.isFinite(n)) {
    return startingBalance ? `${n}% ($${Math.round(startingBalance * n / 100).toLocaleString()})` : `${n}%`
  }
  if (['daily_loss_limit', 'starting_balance', 'trailing_drawdown', 'daily_profit_target'].includes(field) && Number.isFinite(n)) {
    return `$${n.toLocaleString()}`
  }
  return String(v)
}

// Flag a personal limit changed FREQUENT_COUNT+ times within FREQUENT_WINDOW_DAYS.
export const FREQUENT_WINDOW_DAYS = 14
export const FREQUENT_COUNT = 3

// Personal limits the user controls (as opposed to prop-firm rules).
export const PERSONAL_LIMITS = ['daily_loss_limit', 'risk_per_trade_pct', 'max_contracts'] as const

export function isLoosening(row: SettingsHistoryRow): boolean {
  if (!(PERSONAL_LIMITS as readonly string[]).includes(row.field) || row.status === 'cancelled') return false
  const o = row.old_value == null ? null : Number(row.old_value)
  const n = row.new_value == null ? null : Number(row.new_value)
  if (o === n) return false
  if (row.field !== 'risk_per_trade_pct' && n === null) return true // removed the limit
  if (o === null || n === null) return false
  return n > o
}
