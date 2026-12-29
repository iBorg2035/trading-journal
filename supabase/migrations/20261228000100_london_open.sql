-- London starts when London opens, 8:00 AM there, worked out for each date. That is 3:00 AM
-- ET, and 4:00 AM in the weeks when only one of the two has changed its clocks. It used to
-- start at 2:00, an hour early or more. Asia now runs until London opens, so the sessions
-- still cover all 24 hours; the rest is unchanged. Must match lib/sessions.ts.
create function public.session_for(t time, d date) returns text
language sql stable set search_path = '' as $$
  select case
    when t is null then null
    when t >= '18:00' or t < coalesce((((d + time '08:00') at time zone 'Europe/London') at time zone 'America/New_York')::time, '03:00') then 'asia'
    when t < '07:00' then 'london'
    when t < '09:30' then 'ny_pre'
    when t < '12:00' then 'ny_am'
    when t < '13:30' then 'ny_lunch'
    else 'ny_pm'
  end
$$;

create or replace function public.fill_session() returns trigger
language plpgsql set search_path = '' as $$
begin
  if NEW.session is null or NEW.session in ('pre-market', 'rth', 'after-hours', 'overnight') then
    NEW.session := public.session_for(NEW.time, NEW.date);
  end if;
  return NEW;
end
$$;

-- The old one, which only knew the time.
drop function public.session_for(time);

-- Trades from before London's open that were tagged London. Only the session label changes.
update public.trades set session = 'asia' where session = 'london' and public.session_for(time, date) = 'asia';
update public.backtest_trades set session = 'asia' where session = 'london' and public.session_for(time, date) = 'asia';
