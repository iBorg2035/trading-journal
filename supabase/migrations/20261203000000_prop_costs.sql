-- What the prop business costs: evaluation fees, PA activations, resets and
-- subscriptions (trade copier, market data, platform). The Business page sets them
-- against payouts for the net profit of the whole operation and the all-in cost of
-- each funded account. One row per charge, or one row per subscription that bills
-- monthly (repeats = 'monthly'; ends_on once it's cancelled).

create table if not exists prop_costs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  -- null: not tied to one account (subscriptions). An account deleted from the
  -- journal keeps its costs: the money was still spent.
  account_id uuid references accounts on delete set null,
  category text not null check (category in ('evaluation', 'activation', 'reset', 'subscription', 'other')),
  label text check (label is null or char_length(label) between 1 and 80), -- e.g. "SyncFutures"
  amount numeric(10, 2) not null check (amount > 0 and amount < 100000),
  spent_on date not null,                      -- the charge (monthly: the first one)
  repeats text not null default 'once' check (repeats in ('once', 'monthly')),
  ends_on date,                                -- monthly: the last charge is on or before this day
  notes text check (notes is null or char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  check (ends_on is null or (repeats = 'monthly' and ends_on >= spent_on))
);

alter table prop_costs enable row level security;
drop policy if exists "own prop costs" on prop_costs;
create policy "own prop costs" on prop_costs for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id
    and (account_id is null
      or exists (select 1 from accounts a where a.id = account_id and a.user_id = (select auth.uid()))));

create index if not exists idx_prop_costs_user on prop_costs (user_id, spent_on);
create index if not exists idx_prop_costs_account on prop_costs (account_id);
