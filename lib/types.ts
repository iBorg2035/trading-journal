export type AssetType = 'options' | 'futures' | 'stocks' | 'crypto' | 'bets'
export type Side = 'long' | 'short'
export type OptionType = 'call' | 'put' | 'spread'
export type Emotion = 'great' | 'good' | 'neutral' | 'bad' | 'terrible'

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
  exit_price: number
  exit_qty: number
  fees: number
  point_value: number
  gross_pnl: number
  net_pnl: number
  strategy: string | null
  emotion: Emotion | null
  exit_reason: string | null
  playbook: string | null
  notes: string | null
  created_at: string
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
  strategy: string
  emotion: Emotion | ''
  exit_reason: string
  playbook: string
  notes: string
}
