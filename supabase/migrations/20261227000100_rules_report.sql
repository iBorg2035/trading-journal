-- The rules check: a report on the 1st and the 16th of each month, on how well the half
-- month before kept to the Trading Plan and what that did to the results. Written by the
-- rules-report Edge Function, shown on the Reports tab, and emailed if switched on there.
-- Safe to re-run.

-- Two more rules the journal checks on every trade (Trading Plan → "Rules the journal checks").
--   skip_start/end — entries inside these ET hours broke it; set both or neither
--   flat_by        — a trade still open at this ET time broke it (needs an exit time)
alter table trading_plan add column if not exists skip_start time;
alter table trading_plan add column if not exists skip_end time;
alter table trading_plan add column if not exists flat_by time;
do $$ begin
  alter table trading_plan add constraint trading_plan_skip_hours_check
    check ((skip_start is null) = (skip_end is null) and (skip_start is null or skip_start <> skip_end));
exception when duplicate_object then null;
end $$;

-- Whether to email each new report, and the trading day the plan started: the report's
-- running total counts from there (empty: from rules_from).
alter table trading_plan add column if not exists report_email boolean not null default false;
alter table trading_plan add column if not exists report_from date;

-- How the email of a report went. Empty for reports that aren't emailed.
alter table reports add column if not exists emailed_at timestamptz;
alter table reports add column if not exists email_tried_at timestamptz;
alter table reports add column if not exists email_error text;

-- At 22:00 and 23:00 UTC (from 5 or 6 PM in New York) on the 1st to the 5th and the 16th to
-- the 20th. The first run writes and emails the report. The later ones add trades that were
-- logged late, and email it only if that failed. Same publishable key as the market-data
-- job, read from that job so no key is written into this file.
do $$
declare
  pub_key text;
  fn constant text := 'https://wdtcsoowgqpuirazapvw.supabase.co/functions/v1/rules-report';
begin
  select substring(command from 'sb_publishable_[A-Za-z0-9_-]+') into pub_key
  from cron.job where jobname = 'capture-market-data';
  if pub_key is null then
    raise warning 'capture-market-data job not found: schedule rules-report by hand';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'rules-report';
  perform cron.schedule('rules-report', '0 22,23 1-5,16-20 * *', format(
    $cmd$select net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', %L, 'Authorization', %L), body := '{}'::jsonb, timeout_milliseconds := 60000);$cmd$,
    fn, pub_key, 'Bearer ' || pub_key));
end
$$;
