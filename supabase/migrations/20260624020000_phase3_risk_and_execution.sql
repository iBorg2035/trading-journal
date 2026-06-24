-- Phase 3: Risk foundation (account / prop-firm profile) + execution analytics (MAE/MFE)
-- Run this in the Supabase SQL Editor.

-- ---------------------------------------------------------------------------
-- Account / prop-firm profile — one row per user. Drives the daily loss-limit
-- circuit breaker, trailing-drawdown tracker, and position-sizing calculator.
-- ---------------------------------------------------------------------------
create table if not exists account_settings (
  user_id uuid primary key references auth.users not null,
  starting_balance numeric not null default 50000,
  prop_firm text,
  -- Positive dollar amounts; null means "no limit configured".
  daily_loss_limit numeric check (daily_loss_limit is null or daily_loss_limit >= 0),
  daily_profit_target numeric check (daily_profit_target is null or daily_profit_target >= 0),
  trailing_drawdown numeric check (trailing_drawdown is null or trailing_drawdown >= 0),
  -- Most prop firms (Apex, Topstep) stop trailing once the floor reaches the
  -- starting balance, after which it locks there. Set false for a pure trailing model.
  trailing_locks_at_initial boolean not null default true,
  -- Position sizing inputs.
  max_contracts numeric check (max_contracts is null or max_contracts >= 0),
  risk_per_trade_pct numeric not null default 1 check (risk_per_trade_pct >= 0),
  updated_at timestamptz default now()
);

alter table account_settings enable row level security;

create policy "own account_settings" on account_settings for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Execution analytics: Maximum Adverse / Favorable Excursion, stored as the
-- worst/best PRICE reached while the trade was open (same units as entry_price).
-- Dollar excursions and exit efficiency are derived at read time from qty + point_value.
-- ---------------------------------------------------------------------------
alter table trades add column if not exists mae_price numeric; -- worst price against the position
alter table trades add column if not exists mfe_price numeric; -- best price in favor of the position
