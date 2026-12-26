-- Everything a page needs before it can show, in one read (lib/openPage.ts): accounts, plan
-- rules, goals, risk figures, today's signals, the calendar, and how the backup and the price
-- capture are doing. Pages used to ask for these 11 at once and then 2 more. After a quiet
-- minute each of those had to open its own database connection, and on a small server they
-- queued up behind each other. Read-only. Safe to re-run.
--
-- It runs as the person asking, so the privacy rule on every table applies as before.
--
-- p_trading_day: the current trading day (it starts at 18:00 ET), which decides whether an
--                account's evaluation has begun.
-- p_date:        today's date in New York, for today's market signals.
create or replace function public.open_page(p_trading_day date, p_date date)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with mine as materialized (
    select a.* from public.accounts a where a.user_id = (select auth.uid())
  )
  select jsonb_build_object(
    'accounts', (select coalesce(jsonb_agg(to_jsonb(a) order by a.sort_order, a.created_at), '[]'::jsonb) from mine a),
    'plan', (select to_jsonb(p) - 'plan_text' from public.trading_plan p where p.user_id = (select auth.uid())),
    'goals', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'scope', g.scope, 'period', g.period, 'profit_target', g.profit_target, 'loss_limit', g.loss_limit)), '[]'::jsonb)
      from public.trading_goals g where g.user_id = (select auth.uid())
    ),
    -- the sizes traded lately, for the trade plan card's warnings
    'sizes', (
      select coalesce(jsonb_agg(jsonb_build_object('symbol', t.symbol, 'entry_qty', t.entry_qty)), '[]'::jsonb)
      from (select symbol, entry_qty from public.trades where user_id = (select auth.uid())
            order by date desc, time desc limit 30) t
    ),
    -- each active account's trades and payouts, as lib/riskInputs reads them for one account
    'risk', (
      select coalesce(jsonb_object_agg(a.id, jsonb_build_object(
        'trades', (
          select coalesce(jsonb_agg(to_jsonb(t) - 'id' order by t.date desc, t.time desc nulls last, t.created_at desc, t.id), '[]'::jsonb)
          from (
            select x.id, x.date, x.time, x.created_at, x.net_pnl, x.side, x.asset_type, x.entry_price, x.entry_qty, x.exit_qty,
                   x.point_value, x.mae_price, x.mfe_price
            from public.trades x
            where x.account_id = a.id
              -- a day early, for the Sunday evening that belongs to the first day
              and (a.eval_start_date is null or a.eval_start_date > p_trading_day or x.date >= a.eval_start_date - 1)
            order by x.date desc, x.time desc nulls last, x.created_at desc, x.id
            limit 5000
          ) t
        ),
        'payouts', (
          select coalesce(jsonb_agg(jsonb_build_object('requested_on', p.requested_on, 'amount', p.amount) order by p.requested_on, p.id), '[]'::jsonb)
          from public.payouts p where p.account_id = a.id and p.status in ('requested', 'approved', 'paid')
        ))), '{}'::jsonb)
      from mine a where a.status = 'active'
    ),
    'backup', jsonb_build_object(
      'pref', (select jsonb_build_object('weekly', b.weekly, 'updated_at', b.updated_at)
               from public.backup_prefs b where b.user_id = (select auth.uid())),
      'sent', (select jsonb_build_object('started_at', r.started_at, 'bytes', r.bytes, 'detail', r.detail)
               from public.backup_runs r where r.user_id = (select auth.uid()) and r.status = 'sent' order by r.started_at desc limit 1),
      'failed', (select jsonb_build_object('started_at', r.started_at, 'bytes', r.bytes, 'detail', r.detail)
                 from public.backup_runs r where r.user_id = (select auth.uid()) and r.status = 'error' order by r.started_at desc limit 1)
    ),
    'calendar', jsonb_build_object(
      'events', (select coalesce(jsonb_agg(jsonb_build_object(
                   'source', e.source, 'date', e.date, 'time', e.time, 'kind', e.kind, 'name', e.name) order by e.date, e.id), '[]'::jsonb)
                 from public.market_events e),
      'syncs', (select coalesce(jsonb_agg(jsonb_build_object(
                  'source', s.source, 'covered_from', s.covered_from, 'covered_to', s.covered_to, 'ran_at', s.ran_at) order by s.id), '[]'::jsonb)
                from public.market_calendar_syncs s where s.status = 'ok'),
      'failed', (select jsonb_build_object('ran_at', s.ran_at, 'detail', s.detail)
                 from public.market_calendar_syncs s where s.source = 'forexfactory' and s.status = 'error' order by s.ran_at desc limit 1)
    ),
    'capture', jsonb_build_object(
      'ok', (select jsonb_build_object('ran_at', c.ran_at, 'detail', c.detail)
             from public.market_capture_log c where c.status in ('ok', 'partial') order by c.ran_at desc limit 1),
      'failed', (select jsonb_build_object('ran_at', c.ran_at, 'detail', c.detail)
                 from public.market_capture_log c where c.status = 'error' order by c.ran_at desc limit 1)
    ),
    'signals', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'trading_day', m.trading_day, 'signal', m.signal, 'triggered', m.triggered, 'value', m.value, 'baseline', m.baseline,
        'ratio', m.ratio, 'detail', m.detail, 'created_at', m.created_at)), '[]'::jsonb)
      from public.market_signals m where m.trading_day = p_date
    )
  )
$$;

-- Signed-in users only.
revoke all on function public.open_page(date, date) from public, anon;
grant execute on function public.open_page(date, date) to authenticated, service_role;
