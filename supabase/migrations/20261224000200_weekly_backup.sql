-- Weekly backup: every Sunday the weekly-backup Edge Function emails each person who has
-- it switched on (Settings) a file with everything they've put in the journal. The file is
-- SQL that restores itself: run it in the SQL Editor and it puts back what's missing
-- (SETUP.md, "Backups"). Safe to re-run.

-- Who gets one. Off until switched on in Settings...
create table if not exists backup_prefs (
  user_id uuid primary key references auth.users on delete cascade,
  weekly boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table backup_prefs enable row level security;
drop policy if exists "own backup_prefs" on backup_prefs;
create policy "own backup_prefs" on backup_prefs for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
revoke all on backup_prefs from anon, authenticated;
grant select, insert, update on backup_prefs to authenticated;
grant all on backup_prefs to service_role;

-- ...except for whoever already keeps trades here: on from the start.
insert into backup_prefs (user_id, weekly) select distinct user_id, true from trades
on conflict (user_id) do nothing;

-- Every backup sent or tried, so a failure shows up in the app instead of passing unseen.
create table if not exists backup_runs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  week date,             -- the Sunday it's for; null = sent from Settings
  started_at timestamptz not null default now(),
  status text not null default 'sending' check (status in ('sending', 'sent', 'error')),
  counts jsonb,          -- rows in the file, per table
  bytes integer,         -- size of the file
  detail text            -- why it failed
);
-- One weekly backup per person and Sunday, even if the job is called twice at once.
create unique index if not exists backup_runs_one_a_week on backup_runs (user_id, week) where status <> 'error';
create index if not exists backup_runs_latest on backup_runs (user_id, started_at desc);
alter table backup_runs enable row level security;
drop policy if exists "own backup_runs" on backup_runs;
create policy "own backup_runs" on backup_runs for select to authenticated using ((select auth.uid()) = user_id);
revoke all on backup_runs from anon, authenticated;
grant select on backup_runs to authenticated;
grant all on backup_runs to service_role;

-- One person's whole journal as a script that puts it back, parents before children.
-- Returns {"sql": "...", "counts": {"trades": 120, ...}}. Read-only.
--
-- The script adds the rows that are missing and leaves the ones still there as they are.
-- Two cases would otherwise stop it, or restore only half: a row whose parent isn't
-- there (a journal day that was written again since) is skipped, and a link that was
-- cleared when its parent was deleted (the trades of a deleted account) is filled in
-- again. It ends by comparing the file with the journal.
--
-- Covers every table with a user_id, so one added later is included without touching
-- this, plus tables that only hang off one of those (journal_rules -> journal_entries).
-- Left out: market prices and signals (the same for everyone), backup_runs, and the
-- screenshot pictures themselves, which live in Storage (their list is included).
create or replace function public.journal_backup(p_user uuid)
returns jsonb
language plpgsql stable security invoker
set search_path = '' set timezone = 'UTC' set datestyle = 'ISO, MDY' as $fn$
declare
  todo jsonb;         -- table -> the condition that picks this person's rows
  ready text[];
  tbl text;
  rel regclass;
  picks text;
  col record;         -- the table's columns, as pieces of a statement
  link record;        -- its links to other tables, the same way
  n bigint;
  body text;
  add_rows text;
  script text := '';
  counts jsonb := '{}'::jsonb;
  compare text[] := '{}';
begin
  select jsonb_object_agg(c.relname, coalesce(own.cond, child.cond)) into todo
  from pg_catalog.pg_class c
  left join lateral (
    select 'x.user_id = $1' as cond from pg_catalog.pg_attribute a
    where a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped
  ) own on true
  left join lateral (
    select format('exists (select 1 from public.%I p where p.%I = x.%I and p.user_id = $1)', p.relname, pa.attname, ca.attname) as cond
    from pg_catalog.pg_constraint k
    join pg_catalog.pg_class p on p.oid = k.confrelid and p.relnamespace = c.relnamespace
    join pg_catalog.pg_attribute pu on pu.attrelid = p.oid and pu.attname = 'user_id' and not pu.attisdropped
    join pg_catalog.pg_attribute ca on ca.attrelid = k.conrelid and ca.attnum = k.conkey[1]
    join pg_catalog.pg_attribute pa on pa.attrelid = k.confrelid and pa.attnum = k.confkey[1]
    where k.contype = 'f' and k.conrelid = c.oid and cardinality(k.conkey) = 1
    order by k.conname limit 1
  ) child on own.cond is null
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname <> 'backup_runs'
    and coalesce(own.cond, child.cond) is not null;

  while todo <> '{}'::jsonb loop
    -- Tables whose parents are already in the file, so it runs top to bottom.
    select array_agg(k order by k) into ready
    from jsonb_object_keys(todo) k
    where not exists (
      select 1 from pg_catalog.pg_constraint f join pg_catalog.pg_class p on p.oid = f.confrelid
      where f.contype = 'f' and f.conrelid = format('public.%I', k)::regclass
        and p.relnamespace = 'public'::regnamespace and p.relname <> k and todo ? p.relname::text);
    if ready is null then
      raise exception 'these tables refer to each other in a circle: %', todo;
    end if;

    foreach tbl in array ready loop
      picks := todo ->> tbl;
      todo := todo - tbl;
      rel := format('public.%I', tbl)::regclass;

      select string_agg(quote_ident(a.attname), ', ' order by a.attnum) as names,
             string_agg(format('x.%I::text', a.attname), ', ' order by a.attnum) as texts,
             string_agg('%L', ', ' order by a.attnum) as marks,
             string_agg(format('v.%I::%s', a.attname, ty.name), ', ' order by a.attnum) as typed,
             string_agg(format('x.%1$I = v.%1$I::%2$s', a.attname, ty.name), ' and ' order by a.attnum)
               filter (where a.attnum = any (pk.conkey)) as same_row,
             max(a.attname::text) filter (where a.attidentity <> '') as ident
        into col
      from pg_catalog.pg_attribute a
      cross join lateral (select format_type(a.atttypid, a.atttypmod) as name) ty
      left join pg_catalog.pg_constraint pk on pk.conrelid = a.attrelid and pk.contype = 'p'
      where a.attrelid = rel and a.attnum > 0 and not a.attisdropped and a.attgenerated = '';

      select coalesce(string_agg(format(' and (v.%1$I is null or exists (select 1 from public.%3$I p where p.%4$I = v.%1$I::%2$s))',
               a.attname, ty.name, p.relname, pa.attname), '' order by k.conname), '') as parent_there,
             string_agg(format('%1$I = coalesce(x.%1$I, v.%1$I::%2$s)', a.attname, ty.name), ', ' order by k.conname)
               filter (where k.confdeltype = 'n') as refill,
             string_agg(format('x.%1$I is null and v.%1$I is not null', a.attname), ' or ' order by k.conname)
               filter (where k.confdeltype = 'n') as was_cleared
        into link
      from pg_catalog.pg_constraint k
      join pg_catalog.pg_class p on p.oid = k.confrelid and p.relnamespace = 'public'::regnamespace
      join pg_catalog.pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
      join pg_catalog.pg_attribute pa on pa.attrelid = k.confrelid and pa.attnum = k.confkey[1]
      cross join lateral (select format_type(a.atttypid, a.atttypmod) as name) ty
      where k.contype = 'f' and k.conrelid = rel and cardinality(k.conkey) = 1;

      execute format('select count(*), string_agg(format(%L, %s), %L) from public.%I x where %s',
                     '(' || col.marks || ')', col.texts, E',\n', tbl, picks)
        into n, body using p_user;
      counts := counts || jsonb_build_object(tbl, n);
      continue when n = 0;

      add_rows := format('insert into public.%I (%s)%s select %s from v where true%s on conflict do nothing', tbl, col.names,
        case when col.ident is null then '' else ' overriding system value' end, col.typed, link.parent_there);
      script := script || format(E'with v(%s) as (values\n%s\n)', col.names, body) || case when link.refill is null
        then format(E'\n%s;\n', add_rows)
        else format(E', added as (\n%s)\nupdate public.%I x set %s from v where %s and (%s)%s;\n',
          add_rows, tbl, link.refill, col.same_row, link.was_cleared, link.parent_there) end;
      if col.ident is not null then -- new rows must carry on after the restored ones
        script := script || format(E'select setval(pg_get_serial_sequence(%L, %L), (select max(%I) from public.%I));\n',
          format('public.%I', tbl), col.ident, col.ident, tbl);
      end if;
      script := script || E'\n';
      compare := compare || format('(%L, %s, (select count(*) from public.%I x where %s))',
        tbl, n, tbl, replace(picks, '$1', quote_literal(p_user)));
    end loop;
  end loop;

  if compare <> '{}' then
    script := script || format(E'select * from (values\n%s\n) t(what, in_this_file, in_the_journal_now);\n', array_to_string(compare, E',\n'));
  end if;
  return jsonb_build_object('sql', script, 'counts', counts);
end
$fn$;
-- Only the Edge Function may call it.
revoke all on function public.journal_backup(uuid) from public, anon, authenticated;
grant execute on function public.journal_backup(uuid) to service_role;

-- Sundays at 20:00, 21:00, 22:00 and 23:00 UTC (from 3 or 4 PM ET, before the market opens).
-- The first run sends it; the later ones do nothing unless it failed. Same publishable key
-- as the market-data job, read from that job so no key is written into this file.
do $$
declare
  pub_key text;
  fn constant text := 'https://wdtcsoowgqpuirazapvw.supabase.co/functions/v1/weekly-backup';
begin
  select substring(command from 'sb_publishable_[A-Za-z0-9_-]+') into pub_key
  from cron.job where jobname = 'capture-market-data';
  if pub_key is null then
    raise warning 'capture-market-data job not found: schedule weekly-backup by hand';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'weekly-backup';
  perform cron.schedule('weekly-backup', '0 20-23 * * 0', format(
    $cmd$select net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', %L, 'Authorization', %L), body := '{}'::jsonb, timeout_milliseconds := 60000);$cmd$,
    fn, pub_key, 'Bearer ' || pub_key));
end
$$;
