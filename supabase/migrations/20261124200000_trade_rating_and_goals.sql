-- Trade rating (1-5, how well the trade was executed — not its result) and
-- weekly / monthly P&L goals.
-- Run once in the Supabase SQL Editor. Safe to re-run.

alter table trades add column if not exists rating smallint check (rating between 1 and 5);

-- One row per goal period per view. `scope` is what the sidebar's account picker
-- had selected: an account id, 'all' (all accounts) or 'lead' (all accounts, copies
-- once) — each view keeps its own goals because each adds up P&L differently.
create table if not exists trading_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  scope text not null,
  period text not null check (period in ('week', 'month')),
  profit_target numeric check (profit_target is null or profit_target > 0),
  loss_limit numeric check (loss_limit is null or loss_limit > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, scope, period)
);

alter table trading_goals enable row level security;

drop policy if exists "own trading_goals" on trading_goals;
create policy "own trading_goals" on trading_goals for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
