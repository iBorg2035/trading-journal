-- 1-minute market data for the Replay page, one row per CME trading day
-- (a trading day D runs 18:00 ET on D-1 to 17:00 ET on D).
-- Bars are compact arrays: [epoch_seconds_utc, open, high, low, close, volume].
-- Market data isn't user data: any signed-in user can read it; only the
-- capture function (service role) writes it. Not publicly readable — the data
-- sources' terms don't allow republishing.
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists market_days (
  symbol text not null,
  trading_day date not null,
  source text not null check (source in ('databento', 'yahoo')),
  bars jsonb not null,
  bar_count int not null,
  updated_at timestamptz not null default now(),
  primary key (symbol, trading_day)
);
alter table market_days enable row level security;
drop policy if exists "signed-in users read market data" on market_days;
create policy "signed-in users read market data" on market_days for select to authenticated using (true);

-- One row per capture run, so a silent failure is visible.
create table if not exists market_capture_log (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  symbol text not null,
  days_checked int not null default 0,
  days_saved int not null default 0,
  bars_saved int not null default 0,
  status text not null check (status in ('ok', 'partial', 'error', 'throttled')),
  detail text
);
alter table market_capture_log enable row level security;
drop policy if exists "signed-in users read capture log" on market_capture_log;
create policy "signed-in users read capture log" on market_capture_log for select to authenticated using (true);
