-- Notebook: free-form timestamped scratch notes jotted during trading hours.
-- Deliberately NOT account-scoped (same as journal_entries/trading_plan) — these
-- are quick thoughts, not tied to one prop account, and the feature stays simple.
create table if not exists notebook_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  note text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table notebook_entries enable row level security;
drop policy if exists "own notebook_entries" on notebook_entries;
create policy "own notebook_entries" on notebook_entries for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create index if not exists idx_notebook_entries_user_created on notebook_entries (user_id, created_at desc);
