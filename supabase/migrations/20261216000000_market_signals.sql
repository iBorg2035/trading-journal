-- Market signals: conditions found by backtests that the market-signals Edge Function
-- checks each weekday morning. The first is "quiet overnight" (overnight range at most
-- 0.6x its 20-day average -> a smaller day is likely; supabase/functions/market-signals/signal.ts).
-- The web app shows a banner and Calendar badges from market_signals; people who turn
-- signal emails on in Settings get an email with a calendar invite.
-- Safe to re-run.

-- One row per trading day and signal, written once that morning by the Edge Function
-- (and backfilled from the backtest for past days). Market data, not user data: any
-- signed-in user can read it; only the service role writes it.
create table if not exists market_signals (
  trading_day date not null,
  signal text not null check (signal in ('quiet_overnight')),
  triggered boolean not null,
  value numeric not null,        -- today's measure (overnight range, points)
  baseline numeric not null,     -- its 20-day average
  ratio numeric not null,        -- value / baseline
  detail jsonb not null default '{}'::jsonb, -- rthAvg, typicalRange, source ('live' / 'backtest')...
  created_at timestamptz not null default now(),
  primary key (trading_day, signal)
);
alter table market_signals enable row level security;
drop policy if exists "signed-in users read market signals" on market_signals;
create policy "signed-in users read market signals" on market_signals for select to authenticated using (true);

-- Who wants signal emails. Off until switched on in Settings.
create table if not exists signal_alert_prefs (
  user_id uuid primary key references auth.users on delete cascade,
  email boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table signal_alert_prefs enable row level security;
drop policy if exists "own signal_alert_prefs" on signal_alert_prefs;
create policy "own signal_alert_prefs" on signal_alert_prefs for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Emails already sent, so each person gets a day's alert once.
create table if not exists signal_alert_sends (
  trading_day date not null,
  signal text not null,
  user_id uuid not null references auth.users on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (trading_day, signal, user_id)
);
alter table signal_alert_sends enable row level security;
drop policy if exists "own signal_alert_sends" on signal_alert_sends;
create policy "own signal_alert_sends" on signal_alert_sends for select using ((select auth.uid()) = user_id);

-- What each morning run decided, skipped or failed on, so a silent failure is visible.
create table if not exists market_signal_runs (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  trading_day date not null,
  signal text not null,
  status text not null check (status in ('ok', 'skipped', 'error', 'test')),
  detail text
);
create index if not exists market_signal_runs_day on market_signal_runs (trading_day, status);
alter table market_signal_runs enable row level security;
drop policy if exists "signed-in users read signal runs" on market_signal_runs;
create policy "signed-in users read signal runs" on market_signal_runs for select to authenticated using (status <> 'test');

-- Every 5 minutes, 13:00-15:55 UTC on weekdays: that covers 9:40-10:30 ET in both EST
-- and EDT; the function returns at once outside that window. Same publishable key as
-- the market-data job, read from that job so no key is written into this file.
do $$
declare
  pub_key text;
  fn constant text := 'https://wdtcsoowgqpuirazapvw.supabase.co/functions/v1/market-signals';
begin
  select substring(command from 'sb_publishable_[A-Za-z0-9_-]+') into pub_key
  from cron.job where jobname = 'capture-market-data';
  if pub_key is null then
    raise warning 'capture-market-data job not found: schedule market-signals by hand';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'market-signals';
  perform cron.schedule('market-signals', '*/5 13-15 * * 1-5', format(
    $cmd$select net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', %L, 'Authorization', %L), body := '{}'::jsonb, timeout_milliseconds := 60000);$cmd$,
    fn, pub_key, 'Bearer ' || pub_key));
end
$$;
