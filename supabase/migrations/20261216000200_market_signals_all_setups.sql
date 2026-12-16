-- Market signals, part 2: the morning check now covers every stat-hunt hit that can be
-- known by 11:00 ET (supabase/functions/market-signals/setups.ts), not just the quiet
-- overnight, and runs every 15 minutes from 5:00 to 11:00 ET on weekdays.
-- Safe to re-run.

alter table market_signals drop constraint if exists market_signals_signal_check;
alter table market_signals add constraint market_signals_signal_check check (signal in (
  'quiet_overnight',     -- Hit 1: overnight range <= 0.6x its 20-day average -> smaller day
  'big_day_smaller',     -- Hit 2: yesterday >= 1.5x its average -> today's range smaller
  'quiet_first_hour',    -- Hit 3: 9:30-10:30 <= 0.7x its average -> below-average day
  'trend_from_open',     -- Hit 4: 10:30 price >= 0.5x an average day from the open -> close on that side
  'open_outside_range',  -- Hit 5: open beyond yesterday's high/low -> close on that side of yesterday's close
  'overnight_took_high', -- Hit 7: overnight above yesterday's high -> 9:30-16:00 trades above it too
  'quiet_day_bigger'     -- Hit 8: yesterday <= 0.7x its average -> today's range bigger
));

-- Every 15 minutes, 9:00-16:45 UTC on weekdays: that covers 5:00-11:00 ET in both EST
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
  perform cron.schedule('market-signals', '*/15 9-16 * * 1-5', format(
    $cmd$select net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', %L, 'Authorization', %L), body := '{}'::jsonb, timeout_milliseconds := 60000);$cmd$,
    fn, pub_key, 'Bearer ' || pub_key));
end
$$;
