-- How far did each trade go for and against you before it closed? For Analytics' "How far
-- your trades ran" (lib/tradeRange.ts). Read-only: it looks at the saved 1-minute prices
-- (market_days) and never touches the trades. Safe to re-run.
--
-- p_trades: [{"i":0,"symbol":"MNQ","side":"long","date":"2026-12-02","time":"10:05:12",
--             "exit_time":"10:31:40","entry":27500,"exit":27540}, ...]
--   times are US-Eastern, as the journal saves them; an exit earlier than the entry is
--   after midnight.
-- Returns the worst and best PRICE of each trade it can judge:
--   [{"i":0,"worst":27481.25,"best":27562.5}, ...]
-- A trade is left out when the saved prices can't be trusted for it: its entry or exit isn't
-- in that minute's range (a wrong time, another contract month), or more than a tenth of
-- its minutes are missing.
-- The minutes of the entry and the exit count only as the entry and exit prices: whether
-- their highs and lows came before or after the fill isn't known. So both are "at least".
create or replace function public.trade_ranges(p_trades jsonb)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with asked as materialized (
    select (x->>'i')::integer as i, x->>'symbol' as symbol, x->>'side' = 'long' as long,
           (x->>'entry')::numeric as entry, (x->>'exit')::numeric as exit,
           (x->>'date')::date + (x->>'time')::time as opened,
           (x->>'date')::date + (x->>'exit_time')::time
             + case when (x->>'exit_time')::time < (x->>'time')::time then interval '1 day' else interval '0' end as closed
    from jsonb_array_elements(p_trades) x
  ), t as materialized (
    select i, symbol, long, entry, exit,
           (opened + interval '6 hours')::date as trading_day, -- it starts at 18:00 ET
           extract(epoch from date_trunc('minute', opened) at time zone 'America/New_York')::bigint as first_minute,
           extract(epoch from date_trunc('minute', closed) at time zone 'America/New_York')::bigint as last_minute
    from asked
  ), bars as materialized ( -- each day's prices unpacked once: [time, open, high, low, close, volume]
    select d.symbol, d.trading_day, (b->>0)::bigint as minute, (b->>2)::numeric as high, (b->>3)::numeric as low
    from public.market_days d cross join lateral jsonb_array_elements(d.bars) b
    where (d.symbol, d.trading_day) in (select symbol, trading_day from t)
  ), seen as (
    select t.i,
           bool_or(b.minute = t.first_minute and t.entry between b.low - 1 and b.high + 1) as entry_ok,
           bool_or(b.minute = t.last_minute and t.exit between b.low - 1 and b.high + 1) as exit_ok,
           count(*) filter (where b.minute > t.first_minute and b.minute < t.last_minute) as found,
           max(b.high) filter (where b.minute > t.first_minute and b.minute < t.last_minute) as high,
           min(b.low) filter (where b.minute > t.first_minute and b.minute < t.last_minute) as low
    from t join bars b on b.symbol = t.symbol and b.trading_day = t.trading_day
      and b.minute >= t.first_minute and b.minute <= t.last_minute
    group by t.i
  ), r as (
    select t.i, t.long,
           least(t.entry, t.exit, s.low) as low, greatest(t.entry, t.exit, s.high) as high
    from t join seen s using (i)
    where s.entry_ok and s.exit_ok and s.found >= 0.9 * ((t.last_minute - t.first_minute) / 60 - 1)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'i', i, 'worst', case when long then low else high end, 'best', case when long then high else low end
  ) order by i), '[]'::jsonb)
  from r
$$;

-- Signed-in users only; market_days' own rule decides whose prices they can read (the owner's).
revoke all on function public.trade_ranges(jsonb) from public, anon;
grant execute on function public.trade_ranges(jsonb) to authenticated, service_role;
