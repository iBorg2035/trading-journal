// Everything a page needs before it can show, in one read: the database's open_page function
// (supabase/migrations/20261226000100_open_page.sql says why it's one). lib/session hands the
// parts out. Without the function (its migration hasn't run, or the call failed) this is null
// and lib/session reads each part on its own, as it did before.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Account } from './types'
import type { EventRow, SyncRow } from './marketCalendar'
import type { SignalRow } from './marketSignals'
import type { BackupRunRow } from './backups'
import type { MarketCapture, RunNote } from './marketCapture'
import { etCalendarDate, serverCurrentTradingDate, type RiskTrade } from './risk'

export interface PayoutRow { requested_on: string; amount: number }
export interface GoalRowOf { scope: string; period: string; profit_target: number | null; loss_limit: number | null }
export interface SizeRow { symbol: string; entry_qty: number | null }

export interface OpenPage {
  accounts: Account[]
  plan: Record<string, unknown> | null // the trading_plan row, without its text
  goals: GoalRowOf[]
  sizes: SizeRow[] // the newest 30 trades
  risk: Record<string, { trades: RiskTrade[]; payouts: PayoutRow[] }> // active accounts, by id
  backup: { pref: { weekly: boolean; updated_at: string | null } | null; sent: BackupRunRow | null; failed: BackupRunRow | null }
  calendar: { events: EventRow[]; syncs: SyncRow[]; failed: RunNote | null }
  capture: MarketCapture
  signals: SignalRow[]
  owner?: boolean // is this whoever runs the journal (lib/owner)? Since the sign-ups migration.
}

export async function loadOpenPage(supabase: SupabaseClient): Promise<OpenPage | null> {
  const { data, error } = await supabase.rpc('open_page',
    { p_trading_day: serverCurrentTradingDate(), p_date: etCalendarDate() }, { get: true })
  return error ? null : data as OpenPage | null
}
