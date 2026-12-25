-- Security + performance cleanup from the Supabase advisors (2026-10-05).
-- Safe to re-run.

-- ---------------------------------------------------------------------------
-- 1. Lock down journal_data. Its only policy was "Allow all operations"
--    (using true / with check true), so anyone holding the public anon key could
--    read, overwrite, or delete it. Nothing in this app uses the table (legacy
--    "tj2-*" keys). RLS stays enabled, so with no policy it is deny-all for
--    anon/authenticated; the data is kept and still reachable via the dashboard.
-- ---------------------------------------------------------------------------
do $$ begin
  if to_regclass('public.journal_data') is not null then
    drop policy if exists "Allow all operations" on journal_data;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Pin the trigger function's search_path (lint 0011).
-- ---------------------------------------------------------------------------
do $$ begin
  if to_regprocedure('public.update_timestamp()') is not null then
    alter function public.update_timestamp() set search_path = '';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Evaluate auth.uid() once per query instead of once per row (lint 0003).
--    Same access rules as before — `for all using (...)` already applied the
--    USING expression as the write check; it is now spelled out explicitly.
-- ---------------------------------------------------------------------------
drop policy if exists "own trades" on trades;
create policy "own trades" on trades for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own journal" on journal_entries;
create policy "own journal" on journal_entries for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own rules" on rules;
create policy "own rules" on rules for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own journal_rules" on journal_rules;
create policy "own journal_rules" on journal_rules for all
  using (exists (
    select 1 from journal_entries je
    where je.id = journal_entry_id and je.user_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from journal_entries je
    where je.id = journal_entry_id and je.user_id = (select auth.uid())
  ));

drop policy if exists "own screenshots" on journal_screenshots;
create policy "own screenshots" on journal_screenshots for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own account_settings" on account_settings;
create policy "own account_settings" on account_settings for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own backtest_trades" on backtest_trades;
create policy "own backtest_trades" on backtest_trades for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- 4. Cover unindexed foreign keys (lint 0001) — speeds up cascading deletes.
-- ---------------------------------------------------------------------------
create index if not exists idx_journal_rules_rule_id on journal_rules (rule_id);
create index if not exists idx_journal_screenshots_entry_id on journal_screenshots (journal_entry_id);
