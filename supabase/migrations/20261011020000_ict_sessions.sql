-- Sessions as an MNQ/ICT trader thinks of them, in US-Eastern, covering all 24h:
--   asia      18:00-02:00   Globex reopen + Asian range
--   london    02:00-07:00   London open killzone
--   ny_pre    07:00-09:30   London close / pre-open
--   ny_am     09:30-12:00   NY open, 10:00 silver bullet
--   ny_lunch  12:00-13:30
--   ny_pm     13:30-18:00   afternoon, close, post-close
-- Replaces pre-market / rth / after-hours / overnight (equity-market buckets).

create or replace function public.session_for(t time) returns text
language sql immutable set search_path = '' as $$
  select case
    when t is null then null
    when t >= '18:00' or t < '02:00' then 'asia'
    when t < '07:00' then 'london'
    when t < '09:30' then 'ny_pre'
    when t < '12:00' then 'ny_am'
    when t < '13:30' then 'ny_lunch'
    else 'ny_pm'
  end
$$;

-- Fill the session from the entry time when it's blank or uses a retired value, so
-- every path (trade form, CSV import, the Grok routine, an old open browser tab)
-- ends up tagged. An explicit new-style session is kept as an override.
create or replace function public.fill_session() returns trigger
language plpgsql set search_path = '' as $$
begin
  if NEW.session is null or NEW.session in ('pre-market', 'rth', 'after-hours', 'overnight') then
    NEW.session := public.session_for(NEW.time);
  end if;
  return NEW;
end
$$;
revoke execute on function public.fill_session() from public, anon, authenticated;

alter table trades drop constraint if exists trades_session_check;
alter table backtest_trades drop constraint if exists backtest_trades_session_check;

update trades set session = public.session_for(time);
update backtest_trades set session = public.session_for(time);

alter table trades add constraint trades_session_check
  check (session is null or session in ('asia', 'london', 'ny_pre', 'ny_am', 'ny_lunch', 'ny_pm'));
alter table backtest_trades add constraint backtest_trades_session_check
  check (session is null or session in ('asia', 'london', 'ny_pre', 'ny_am', 'ny_lunch', 'ny_pm'));

drop trigger if exists fill_session on trades;
create trigger fill_session before insert or update of session, time on trades
  for each row execute function public.fill_session();
drop trigger if exists fill_session on backtest_trades;
create trigger fill_session before insert or update of session, time on backtest_trades
  for each row execute function public.fill_session();
