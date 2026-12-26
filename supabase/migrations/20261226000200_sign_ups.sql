-- Sign-ups, for people the owner approves. Everyone gets their own private journal: every
-- personal table already shows people only their own rows. What this adds:
--   * who the owner is (app_owner, is_owner);
--   * a guest list (invites): no account can be made with an email that isn't on it;
--   * market prices, signals and the emails become the owner's only;
--   * a place for each person's own Claude key (ai_keys), sealed by the site before it gets here;
--   * limits on what one person can store, so nobody can fill the owner's database;
--   * clear_person, for deleting an account (supabase/functions/remove-account).
-- Safe to re-run.

do $$ begin
  if to_regclass('public.app_owner') is not null then return; end if;

  -- One row. No "on delete": the owner's sign-in can't be deleted, which protects their journal.
  create table public.app_owner (
    one boolean primary key default true check (one),
    owner_id uuid not null references auth.users
  );
  alter table public.app_owner enable row level security;
  create policy "the owner sees who they are" on public.app_owner for select to authenticated
    using (owner_id = (select auth.uid()));
  revoke all on public.app_owner from anon, authenticated;
  grant select on public.app_owner to authenticated;

  -- The guest list. joined_at and person_id are filled in when someone makes their account.
  create table public.invites (
    email text primary key check (email = lower(btrim(email)) and length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    invited_at timestamptz not null default now(),
    joined_at timestamptz,
    person_id uuid unique references auth.users on delete cascade
  );
  alter table public.invites enable row level security;

  -- Each person's own Claude key: sealed text that only the site's server can open, and its
  -- last 4 characters to recognise it by. (person_id, not user_id: the weekly backup takes
  -- every table that has a user_id, and keys don't belong in an email.)
  create table public.ai_keys (
    person_id uuid primary key references auth.users on delete cascade,
    sealed text not null check (length(sealed) between 20 and 1000),
    last4 text not null check (length(last4) = 4),
    saved_at timestamptz not null default now()
  );
  alter table public.ai_keys enable row level security;
  create policy "own ai key" on public.ai_keys for all to authenticated
    using ((select auth.uid()) = person_id) with check ((select auth.uid()) = person_id);
  revoke all on public.ai_keys from anon, authenticated;
  grant select, insert, update, delete on public.ai_keys to authenticated;
  grant all on public.app_owner, public.invites, public.ai_keys to service_role;
end $$;

-- Is the person asking the owner? Reads app_owner as them, and they only see it if they are.
create or replace function public.is_owner() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.app_owner o where o.owner_id = (select auth.uid()))
$$;
revoke all on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated, service_role;

do $$ begin
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'invites') then return; end if;
  create policy "the owner's guest list" on public.invites for all to authenticated
    using ((select public.is_owner())) with check ((select public.is_owner()));
  revoke all on public.invites from anon, authenticated;
  grant select, delete, insert (email) on public.invites to authenticated;
end $$;

-- The owner here: whoever has the most trades, else the oldest account. A new project has
-- nobody yet, and its first account becomes the owner (note_joined).
insert into public.app_owner (owner_id)
select id from (
  (select user_id as id, 1 as pick from public.trades group by user_id order by count(*) desc limit 1)
  union all
  (select id, 2 from auth.users order by created_at limit 1)
) t order by pick limit 1
on conflict do nothing;

-- Accounts from before there was a list go on it, so the owner can see and remove them.
insert into public.invites (email, invited_at, joined_at, person_id)
select lower(btrim(u.email)), u.created_at, u.created_at, u.id from auth.users u
where lower(btrim(u.email)) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and not exists (select 1 from public.app_owner o where o.owner_id = u.id)
on conflict do nothing;

-- No account without an invite, however it's asked for: Google, email or a direct call to
-- Supabase. The site sees "Database error saving new user" and explains (lib/signIn.ts).
create or replace function public.check_invite() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.app_owner)
     and not exists (select 1 from public.invites i where i.email = lower(btrim(new.email))) then
    raise exception 'this email is not on the guest list';
  end if;
  return new;
end $$;

create or replace function public.note_joined() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.app_owner (owner_id) values (new.id) on conflict do nothing; -- a new project's first account
  update public.invites set joined_at = now(), person_id = new.id where email = lower(btrim(new.email));
  return null;
end $$;
revoke all on function public.check_invite() from public, anon, authenticated;
revoke all on function public.note_joined() from public, anon, authenticated;

create or replace trigger check_invite before insert on auth.users for each row execute function public.check_invite();
create or replace trigger note_joined after insert on auth.users for each row execute function public.note_joined();

-- Market prices and what's worked out from them: the owner's only (they aren't ours to share).
-- The calendar stays open to everyone signed in. edge_signals only exists in the first project.
do $$ declare r record; begin
  for r in select * from (values
    ('market_days', 'signed-in users read market data', 'the owner reads market data', '(select public.is_owner())'),
    ('market_capture_log', 'signed-in users read capture log', 'the owner reads capture log', '(select public.is_owner())'),
    ('market_signals', 'signed-in users read market signals', 'the owner reads market signals', '(select public.is_owner())'),
    ('market_signal_runs', 'signed-in users read signal runs', 'the owner reads signal runs', 'status <> ''test'' and (select public.is_owner())'),
    ('edge_signals', 'signed-in users read edge_signals', 'the owner reads edge_signals', '(select public.is_owner())')
  ) v(tab, was, becomes, rule) loop
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = r.tab and policyname = r.was) then
      execute format('alter policy %I on public.%I using (%s)', r.was, r.tab, r.rule);
      execute format('alter policy %I on public.%I rename to %I', r.was, r.tab, r.becomes);
    end if;
  end loop;
end $$;

-- The backup and signal emails go out through the owner's inbox: only the owner can turn them on.
alter policy "own backup_prefs" on public.backup_prefs
  with check ((select auth.uid()) = user_id and (select public.is_owner()));
alter policy "own signal_alert_prefs" on public.signal_alert_prefs
  with check ((select auth.uid()) = user_id and (select public.is_owner()));

-- How much one person can keep in a table, in MB. The free database holds 500 MB for everyone,
-- and once it's full nobody can save anything. No limit for the owner or the scheduled jobs.
create or replace function public.within_limit() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  me constant uuid := (select auth.uid());
  used bigint;
begin
  if me is null or public.is_owner() then return null; end if;
  execute format('select coalesce(sum(pg_column_size(x.*)), 0) from public.%I x where %s',
                 tg_table_name, coalesce(tg_argv[1], 'x.user_id = $1')) into used using me;
  if used > tg_argv[0]::int * 1048576 then
    raise exception 'That is more than one person can keep here (% MB of %). Delete some first, or ask whoever runs this journal.',
      tg_argv[0], replace(tg_table_name, '_', ' ');
  end if;
  return null;
end $$;
revoke all on function public.within_limit() from public, anon, authenticated;

do $$ declare t text; begin
  for t in select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped
           where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' loop
    execute format('create or replace trigger within_limit after insert or update on public.%I for each statement execute function public.within_limit(%L)',
                   t, case when t in ('trades', 'backtest_trades') then 10 else 3 end);
  end loop;
end $$;
create or replace trigger within_limit after insert or update on public.journal_rules for each statement
  execute function public.within_limit('3', 'exists (select 1 from public.journal_entries e where e.id = x.journal_entry_id and e.user_id = $1)');

-- Screenshots: 100 MB each (the free plan holds 1 GB for everyone), again except for the owner.
create or replace function public.picture_room() returns boolean
language sql stable security invoker set search_path = '' as $$
  select public.is_owner() or (
    select coalesce(sum((o.metadata ->> 'size')::bigint), 0) < 100 * 1048576 from storage.objects o
    where o.bucket_id = 'journal-screenshots' and (storage.foldername(o.name))[1] = (select auth.uid())::text)
$$;
revoke all on function public.picture_room() from public, anon;
grant execute on function public.picture_room() to authenticated, service_role;
alter policy "Users upload own screenshots" on storage.objects with check (
  bucket_id = 'journal-screenshots' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.picture_room()));

-- One person's rows in the tables that would otherwise stop their sign-in from being deleted.
-- Everything else of theirs goes with the sign-in. Only the Edge Function may call it.
create or replace function public.clear_person(p_person uuid) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.app_owner where owner_id = p_person) then
    raise exception 'this is the owner''s journal, which is never deleted from here';
  end if;
  delete from public.journal_screenshots where user_id = p_person;
  delete from public.journal_entries where user_id = p_person;
  delete from public.rules where user_id = p_person;
  delete from public.trades where user_id = p_person;
  delete from public.backtest_trades where user_id = p_person;
  delete from public.account_settings where user_id = p_person;
end $$;
revoke all on function public.clear_person(uuid) from public, anon, authenticated;
grant execute on function public.clear_person(uuid) to service_role;

-- What every page reads first now also says whether this is the owner (lib/session.ts).
do $$ begin
  if to_regprocedure('public.open_page_parts(date, date)') is null then
    alter function public.open_page(date, date) rename to open_page_parts;
  end if;
end $$;
create or replace function public.open_page(p_trading_day date, p_date date) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select public.open_page_parts(p_trading_day, p_date) || jsonb_build_object('owner', public.is_owner())
$$;
revoke all on function public.open_page(date, date) from public, anon;
grant execute on function public.open_page(date, date) to authenticated, service_role;
