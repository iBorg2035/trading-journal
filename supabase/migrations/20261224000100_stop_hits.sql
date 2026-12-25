-- "Would a stop have been hit before the trade's own exit?" for Monthly Review's
-- "A $185 stop on every trade" line (lib/stopCheck.ts). Read-only: it looks at the saved
-- 1-minute prices (market_days) and never touches the trades. Safe to re-run.
--
-- p_trades: [{"i":0,"symbol":"MNQ","side":"long","date":"2026-12-02","time":"10:05:12",
--             "exit_time":null,"entry":27500,"exit":27540,"stop":43.75}, ...]
--   times are US-Eastern, as the journal saves them; stop = points from the entry.
-- Returns one object per trade: [{"i":0,"hit":false,"exact":false}, ...]
--   hit    true  - price went `stop` points against the trade before it closed;
--          null  - can't tell: no saved prices, or the entry isn't in that minute's range
--                  (a wrong time, another contract month).
--   exact  false - no exit time saved. The trade then counts as over the first time price
--                  came back to its exit price, the earliest it can have closed, so a
--                  false `hit` may really have been one.
-- The minutes of the entry and the exit are left out: whether their extremes came before
-- or after the fill isn't known.
create or replace function public.stop_hits(p_trades jsonb)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with asked as materialized (
    select (x->>'i')::integer as i, x->>'symbol' as symbol, x->>'side' = 'long' as long,
           (x->>'entry')::numeric as entry, (x->>'exit')::numeric as exit, (x->>'stop')::numeric as stop,
           (x->>'date')::date + (x->>'time')::time as opened,
           -- an exit earlier than the entry is after midnight
           (x->>'date')::date + (x->>'exit_time')::time
             + case when (x->>'exit_time')::time < (x->>'time')::time then interval '1 day' else interval '0' end as closed
    from jsonb_array_elements(p_trades) x
  ), t as materialized (
    select i, symbol, long, entry, exit, stop,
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
           bool_or(b.minute = t.first_minute and t.entry between b.low - 1 and b.high + 1) as matches,
           min(b.minute) filter (where t.exit between b.low and b.high) as at_exit_price,
           min(b.minute) filter (where b.minute > t.first_minute
             and case when t.long then t.entry - b.low else b.high - t.entry end >= t.stop) as at_stop
    from t join bars b on b.symbol = t.symbol and b.trading_day = t.trading_day
      and b.minute >= t.first_minute and b.minute <= coalesce(t.last_minute, b.minute)
    group by t.i
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'i', t.i,
    'hit', case when s.matches and coalesce(t.last_minute, s.at_exit_price) is not null
                then coalesce(s.at_stop < coalesce(t.last_minute, s.at_exit_price), false) end,
    'exact', t.last_minute is not null) order by t.i), '[]'::jsonb)
  from t left join seen s using (i)
$$;

-- Signed-in users only (they can already read market_days).
revoke all on function public.stop_hits(jsonb) from public, anon;
grant execute on function public.stop_hits(jsonb) to authenticated, service_role;
