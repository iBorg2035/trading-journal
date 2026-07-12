-- Manual backtesting log: a fully separate table from `trades`, not a flag on it.
-- Backtests are hypothetical (no real money), so they must never be reachable by
-- the Risk page's daily loss-limit / trailing-drawdown math or the live Analytics —
-- both read from `trades` only, and a shared table + filter would risk a future
-- query forgetting the filter and silently blending backtest P&L into eval stats.
-- Run this in the Supabase SQL Editor.

create table if not exists backtest_trades (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references auth.users not null,
  date date not null,
  time time,
  symbol text not null,
  asset_type text not null check (asset_type in ('options', 'futures', 'stocks', 'crypto', 'bets')),
  side text not null check (side in ('long', 'short')),
  option_type text check (option_type in ('call', 'put', 'spread')),
  strike numeric,
  expiration date,
  -- A backtest is always evaluated with hindsight, so unlike `trades` there's no
  -- "still open" state — entry/exit are both required from the start.
  entry_price numeric not null default 0,
  entry_qty numeric not null default 1,
  exit_price numeric not null default 0,
  exit_qty numeric not null default 1,
  fees numeric not null default 0,
  point_value numeric not null default 1,
  gross_pnl numeric not null default 0,
  net_pnl numeric not null default 0,
  stop_loss numeric,
  take_profit numeric,
  mae_price numeric,
  mfe_price numeric,
  exit_time time,
  session text check (session in ('pre-market', 'rth', 'after-hours', 'overnight')),
  setup_tags text,
  strategy text,
  playbook text,
  notes text,
  created_at timestamptz default now()
);

alter table backtest_trades enable row level security;

-- Postgres has no CREATE POLICY IF NOT EXISTS — drop-then-create makes this safe
-- to re-run (unlike a bare CREATE POLICY, which errors on a second run).
drop policy if exists "own backtest_trades" on backtest_trades;
create policy "own backtest_trades" on backtest_trades for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists idx_backtest_trades_user_date on backtest_trades (user_id, date);
