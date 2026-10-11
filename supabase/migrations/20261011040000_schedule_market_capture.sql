-- Run the market-data capture every weekday after the 17:00 ET close.
-- 23:15 UTC = 19:15 EDT / 18:15 EST. A 5-day lookback re-covers any missed run.
-- The key is the project's PUBLISHABLE key (already public in the web app); the
-- function itself uses the service role internally and throttles repeat calls.
select cron.unschedule('capture-market-data') where exists (select 1 from cron.job where jobname = 'capture-market-data');
select cron.schedule(
  'capture-market-data',
  '15 23 * * 1-5',
  $$
  select net.http_post(
    url := 'https://wdtcsoowgqpuirazapvw.supabase.co/functions/v1/capture-market-data?days=5',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', '__PUBLISHABLE_KEY__',
      'Authorization', 'Bearer __PUBLISHABLE_KEY__'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
