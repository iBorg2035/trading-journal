-- 1. Per-trade review: standard mistake tags, "did you follow your plan?" and a
--    reviewed flag. Nullable / defaulted, so existing trades and every existing
--    insert (trade form, CSV import, Grokbot) keep working unchanged.
alter table trades add column if not exists mistakes text[];
alter table trades add column if not exists followed_plan boolean;
alter table trades add column if not exists reviewed boolean not null default false;

-- 2. Weekly reviews: one row per user per week, keyed by the week's Monday.
--    Not account-scoped (same as journal_entries / notebook_entries).
create table if not exists weekly_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),
  went_well text,
  didnt_work text,
  lesson text,
  rule_change text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, week_start)
);
alter table weekly_reviews enable row level security;
drop policy if exists "own weekly_reviews" on weekly_reviews;
create policy "own weekly_reviews" on weekly_reviews for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
