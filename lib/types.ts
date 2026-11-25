// A trade is OPEN when it hasn't been closed yet. Check BOTH nullable exit columns
// (not just one) — the app always writes exit_price/exit_qty/gross_pnl/net_pnl
// together, but a future import path or manual SQL edit could leave them out of
// sync, and different views previously checked different single columns, silently
// disagreeing with each other about which trades were open. One shared predicate
// keeps every page consistent.
export function isOpenTrade(t: { exit_price: number | null; net_pnl: number | null }): boolean {
  return t.exit_price == null || t.net_pnl == null
}

export type AssetType = 'options' | 'futures' | 'stocks' | 'crypto' | 'bets'
export type Side = 'long' | 'short'
export type OptionType = 'call' | 'put' | 'spread'
export type Emotion = 'great' | 'good' | 'neutral' | 'bad' | 'terrible'
export type Session = 'asia' | 'london' | 'ny_pre' | 'ny_am' | 'ny_lunch' | 'ny_pm'

export interface Trade {
  id: string
  user_id: string
  date: string
  time: string | null
  symbol: string
  asset_type: AssetType
  side: Side
  option_type: OptionType | null
  strike: number | null
  expiration: string | null
  entry_price: number
  entry_qty: number
  // NULL exit marks an OPEN position (journaled at entry, not yet closed);
  // gross/net P&L stay NULL until the trade closes.
  exit_price: number | null
  exit_qty: number | null
  fees: number
  point_value: number
  gross_pnl: number | null
  net_pnl: number | null
  stop_loss: number | null
  take_profit: number | null
  mae_price: number | null
  mfe_price: number | null
  exit_time: string | null
  session: Session | null
  setup_tags: string | null
  // edge_signals tool keys this trade was taken on; [] = no edge
  edges: string[]
  account_id: string | null
  // Pre-trade checklist snapshot at log time; null = not recorded
  pretrade: PretradeCheck[] | null
  strategy: string | null
  emotion: Emotion | null
  exit_reason: string | null
  playbook: string | null
  notes: string | null
  created_at: string
  // Per-trade review (lib/mistakes). Optional: absent until the 2026-11-24
  // migration adds the columns.
  mistakes?: string[] | null
  followed_plan?: boolean | null
  reviewed?: boolean
  // 1–5 execution rating (lib/rating). Optional: absent until the 2026-11-24 rating
  // and goals migration adds the column.
  rating?: number | null
}

export interface AccountSettings {
  user_id: string
  starting_balance: number
  prop_firm: string | null
  daily_loss_limit: number | null
  daily_profit_target: number | null
  trailing_drawdown: number | null
  trailing_locks_at_initial: boolean
  trailing_mode: 'intraday' | 'eod'
  max_contracts: number | null
  risk_per_trade_pct: number
  eval_start_date: string | null
  updated_at: string | null
  // Trailing floor stops at starting_balance + this (Apex: $100). Optional for old rows.
  trailing_lock_offset?: number
  // Loosened limits waiting for the next trading day (set only by the DB trigger).
  pending_changes?: Record<string, number | null> | null
  pending_effective_date?: string | null
}

export interface JournalEntry {
  id: string
  user_id: string
  date: string
  mood: number | null
  sleep_hrs: number | null
  market_conditions: string | null
  notes: string | null
  created_at: string
}

export interface Rule {
  id: string
  user_id: string
  name: string
  sort_order: number
  created_at: string
}

export interface JournalRule {
  id: string
  journal_entry_id: string
  rule_id: string
  followed: boolean
}

export interface JournalScreenshot {
  id: string
  user_id: string
  journal_entry_id: string | null
  // NULL = day-level screenshot; set = attached to a specific trade.
  trade_id: string | null
  date: string
  storage_path: string
  filename: string
  caption: string | null
  created_at: string
}

// A backtest is a hypothetical trade against historical data — no real money, and
// always evaluated with hindsight, so (unlike Trade) there's no "still open" state:
// entry AND exit are both required from the start. Kept as a separate type/table
// entirely, not a flag on Trade, so it can never reach the live Risk/Analytics math.
export interface BacktestTrade {
  id: string
  user_id: string
  date: string
  time: string | null
  symbol: string
  asset_type: AssetType
  side: Side
  option_type: OptionType | null
  strike: number | null
  expiration: string | null
  entry_price: number
  entry_qty: number
  exit_price: number
  exit_qty: number
  fees: number
  point_value: number
  gross_pnl: number
  net_pnl: number
  stop_loss: number | null
  take_profit: number | null
  mae_price: number | null
  mfe_price: number | null
  exit_time: string | null
  session: Session | null
  setup_tags: string | null
  strategy: string | null
  playbook: string | null
  notes: string | null
  created_at: string
  // The day you DID the backtest (your replay session) — `date` is the market day replayed.
  backtested_on: string
  // NULL = active. A timestamp marks it soft-deleted — hidden from the normal log
  // but recoverable for 1 hour via the Recently Deleted panel.
  deleted_at: string | null
}

export interface BacktestFormData {
  date: string
  backtested_on: string
  time: string
  symbol: string
  asset_type: AssetType
  side: Side
  option_type: OptionType
  strike: string
  expiration: string
  entry_price: string
  entry_qty: string
  exit_price: string
  exit_qty: string
  fees: string
  point_value: string
  stop_loss: string
  take_profit: string
  mae_price: string
  mfe_price: string
  exit_time: string
  session: Session | ''
  setup_tags: string
  strategy: string
  playbook: string
  notes: string
}

export interface TradeFormData {
  date: string
  time: string
  symbol: string
  asset_type: AssetType
  side: Side
  option_type: OptionType
  strike: string
  expiration: string
  entry_price: string
  entry_qty: string
  exit_price: string
  exit_qty: string
  fees: string
  point_value: string
  stop_loss: string
  take_profit: string
  mae_price: string
  mfe_price: string
  exit_time: string
  session: Session | ''
  setup_tags: string
  edges: string[]
  pretrade: PretradeCheck[]
  account_id: string
  strategy: string
  emotion: Emotion | ''
  exit_reason: string
  playbook: string
  notes: string
  mistakes: string[]
  followed_plan: '' | 'yes' | 'no'
  reviewed: boolean
  rating: number | null
}

export interface PretradeCheck {
  id: string
  name: string
  checked: boolean
}

export interface PretradeItem {
  id: string
  user_id: string
  name: string
  sort_order: number
  created_at: string
}

export interface NotebookEntry {
  id: string
  user_id: string
  note: string
  created_at: string
  updated_at: string
}

export interface WeeklyReview {
  id: string
  user_id: string
  week_start: string // the week's Monday
  went_well: string | null
  didnt_work: string | null
  lesson: string | null
  rule_change: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

export interface SettingsHistoryRow {
  id: number
  account_id: string | null
  changed_at: string
  trading_date: string
  field: string
  old_value: string | null
  new_value: string | null
  status: 'applied' | 'scheduled' | 'cancelled'
  effective_date: string | null
  reason: string | null
}

// A trading account (e.g. an Apex performance account or an eval). Carries its own
// risk rules — the AccountSettings fields — plus identity and lifecycle.
export type PayoutStatus = 'requested' | 'approved' | 'paid' | 'denied'

export interface Payout {
  id: string
  account_id: string
  requested_on: string
  amount: number
  status: PayoutStatus
  paid_on: string | null
  notes: string | null
  created_at: string
}

export interface Account extends AccountSettings {
  id: string
  name: string
  broker_account: string | null
  kind: 'evaluation' | 'performance' | 'personal'
  status: 'active' | 'passed' | 'failed' | 'closed'
  sort_order: number
  expires_on: string | null
  profit_target: number | null
  trailing_lock_offset: number
  created_at: string
}
