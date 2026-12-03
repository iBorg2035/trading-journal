-- A market calendar that fills itself (alert banner, Calendar page, Analytics' news
-- days). The capture-market-calendar Edge Function writes here twice a day: this
-- week's high-impact US releases from ForexFactory's calendar export, and FOMC
-- meeting dates from the Fed. Holidays aren't stored: lib/marketCalendar works them
-- out from CME's rules. Signed-in users can read; only the Edge Function writes.

create table if not exists market_events (
  id bigint generated always as identity primary key,
  source text not null check (source in ('static', 'forexfactory', 'fed')),
  date date not null,
  time text check ("time" is null or "time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  kind text not null check (kind in ('FOMC', 'CPI', 'NFP', 'OTHER')),
  name text not null check (char_length(name) between 1 and 120),
  created_at timestamptz not null default now()
);
create index if not exists market_events_source_date on market_events (source, date);
alter table market_events enable row level security;
drop policy if exists "signed-in users read market events" on market_events;
create policy "signed-in users read market events" on market_events for select to authenticated using (true);

create table if not exists market_calendar_syncs (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  source text not null,
  status text not null check (status in ('ok', 'error', 'throttled')),
  covered_from date,
  covered_to date,
  events integer,
  detail text
);
-- One "ok" row per source and window: re-syncing the same week just updates it.
create unique index if not exists market_calendar_syncs_window
  on market_calendar_syncs (source, covered_from, covered_to) where status = 'ok';
alter table market_calendar_syncs enable row level security;
drop policy if exists "signed-in users read calendar syncs" on market_calendar_syncs;
create policy "signed-in users read calendar syncs" on market_calendar_syncs for select to authenticated using (true);

-- Replace one source's events for the dates it covered, atomically, and record the
-- sync. Only the service role (the Edge Function) may call it.
create or replace function public.replace_market_events(p_source text, p_from date, p_to date, p_events jsonb)
returns integer
language plpgsql
set search_path = public
as $$
declare
  n integer;
begin
  if p_source not in ('forexfactory', 'fed') then
    raise exception 'unknown source %', p_source;
  end if;
  -- The Fed's page lists about six years of meetings; ten is the sanity limit.
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3700 then
    raise exception 'bad window % to %', p_from, p_to;
  end if;
  if jsonb_typeof(p_events) is distinct from 'array' then
    raise exception 'events must be a JSON array';
  end if;

  delete from market_events where source = p_source and date between p_from and p_to;
  insert into market_events (source, date, time, kind, name)
  select p_source, (e->>'date')::date, nullif(e->>'time', ''), e->>'kind', e->>'name'
  from jsonb_array_elements(p_events) as e
  where (e->>'date')::date between p_from and p_to;
  get diagnostics n = row_count;

  insert into market_calendar_syncs (source, status, covered_from, covered_to, events)
  values (p_source, 'ok', p_from, p_to, n)
  on conflict (source, covered_from, covered_to) where status = 'ok'
  do update set ran_at = now(), events = excluded.events;
  -- Keep the log short: failures and throttles older than 60 days go.
  delete from market_calendar_syncs where status <> 'ok' and ran_at < now() - interval '60 days';
  return n;
end
$$;
revoke all on function public.replace_market_events(text, date, date, jsonb) from public, anon, authenticated;
grant execute on function public.replace_market_events(text, date, date, jsonb) to service_role;

-- Seed: the hand-entered FOMC / CPI / NFP list (Sep–Dec 2026) the app used until now.
insert into market_events (source, date, time, kind, name)
select 'static', v.d::date, v.t, v.k, v.n
from (values
  ('2026-09-04', '08:30', 'NFP', 'Jobs report (Aug)'),
  ('2026-09-11', '08:30', 'CPI', 'CPI (Aug)'),
  ('2026-09-16', '14:00', 'FOMC', 'FOMC rate decision'),
  ('2026-10-02', '08:30', 'NFP', 'Jobs report (Sep)'),
  ('2026-10-14', '08:30', 'CPI', 'CPI (Sep)'),
  ('2026-10-28', '14:00', 'FOMC', 'FOMC rate decision'),
  ('2026-11-06', '08:30', 'NFP', 'Jobs report (Oct)'),
  ('2026-11-10', '08:30', 'CPI', 'CPI (Oct)'),
  ('2026-12-04', '08:30', 'NFP', 'Jobs report (Nov)'),
  ('2026-12-09', '14:00', 'FOMC', 'FOMC rate decision'),
  ('2026-12-10', '08:30', 'CPI', 'CPI (Nov)')
) as v(d, t, k, n)
where not exists (select 1 from market_events where source = 'static');
insert into market_calendar_syncs (source, status, covered_from, covered_to, events, detail)
values ('static', 'ok', '2026-09-01', '2026-12-24', 11, 'hand-entered FOMC/CPI/NFP list')
on conflict (source, covered_from, covered_to) where status = 'ok' do nothing;

-- Run the Edge Function twice a day (11:05 and 23:05 UTC) with the same publishable
-- key the market-data job already uses — read from that job, so no key is written
-- into this file — and once right away to fill the calendar now.
do $$
declare
  pub_key text;
  fn constant text := 'https://wdtcsoowgqpuirazapvw.supabase.co/functions/v1/capture-market-calendar';
begin
  select substring(command from 'sb_publishable_[A-Za-z0-9_-]+') into pub_key
  from cron.job where jobname = 'capture-market-data';
  if pub_key is null then
    raise warning 'capture-market-data job not found: schedule capture-market-calendar by hand';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'capture-market-calendar';
  perform cron.schedule('capture-market-calendar', '5 11,23 * * *', format(
    $cmd$select net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', %L, 'Authorization', %L), body := '{}'::jsonb, timeout_milliseconds := 60000);$cmd$,
    fn, pub_key, 'Bearer ' || pub_key));
  perform net.http_post(
    url := fn,
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', pub_key, 'Authorization', 'Bearer ' || pub_key),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
end
$$;
