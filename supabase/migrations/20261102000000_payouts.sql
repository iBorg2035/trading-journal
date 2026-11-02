-- Payouts taken from a funded (performance) account. Each one lowers the account
-- balance without being trading P&L, so the Risk page, drawdown cushion and payout
-- eligibility (which restarts after every payout) need them recorded separately.
create table if not exists payouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  account_id uuid not null references accounts on delete cascade,
  requested_on date not null,             -- the trading day the request went in
  amount numeric not null check (amount > 0),
  -- requested/approved/paid all come off the balance; denied doesn't.
  status text not null default 'requested' check (status in ('requested', 'approved', 'paid', 'denied')),
  paid_on date,
  notes text,
  created_at timestamptz default now()
);
alter table payouts enable row level security;
drop policy if exists "own payouts" on payouts;
create policy "own payouts" on payouts for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id
    and exists (select 1 from accounts a where a.id = account_id and a.user_id = (select auth.uid())));
create index if not exists idx_payouts_account on payouts (account_id, requested_on);
create index if not exists idx_payouts_user on payouts (user_id);
