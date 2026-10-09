-- Trading Plan: written plan, pre-trade checklist, limit-change history, and a
-- "loosening takes effect next trading day" rule for the personal risk limits.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Current futures trading day in US-Eastern: rolls at 6pm ET (Globex open), the
-- same rule lib/risk.ts tradingDate() uses on the client.
create or replace function public.current_trading_date() returns date
language sql stable set search_path = '' as $$
  select case
    when extract(hour from (now() at time zone 'America/New_York')) >= 18
      then (now() at time zone 'America/New_York')::date + 1
    else (now() at time zone 'America/New_York')::date
  end
$$;

-- Is new_v a LOOSER limit than old_v? For limits where NULL means "no limit"
-- (daily loss limit, max contracts), removing the limit is loosening and adding
-- one is tightening.
create or replace function public.is_looser_limit(old_v numeric, new_v numeric, null_is_unlimited boolean) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when new_v is not distinct from old_v then false
    when null_is_unlimited and new_v is null then true
    when old_v is null or new_v is null then false
    else new_v > old_v
  end
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists trading_plan (
  user_id uuid primary key references auth.users on delete cascade,
  plan_text text not null default '',
  updated_at timestamptz default now()
);
alter table trading_plan enable row level security;
drop policy if exists "own trading_plan" on trading_plan;
create policy "own trading_plan" on trading_plan for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create table if not exists pretrade_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  name text not null,
  sort_order int not null default 0,
  created_at timestamptz default now()
);
alter table pretrade_checks enable row level security;
drop policy if exists "own pretrade_checks" on pretrade_checks;
create policy "own pretrade_checks" on pretrade_checks for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create index if not exists idx_pretrade_checks_user_sort on pretrade_checks (user_id, sort_order);

-- Snapshot of the pre-trade checklist when the trade was logged:
-- [{"id": "...", "name": "Stop placed?", "checked": true}, ...]. NULL = not recorded.
alter table trades add column if not exists pretrade jsonb;

-- Append-only log of limit changes. Written only by the trigger below (security
-- definer); users can read their own rows but not edit or delete them.
create table if not exists settings_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  changed_at timestamptz not null default now(),
  trading_date date not null default public.current_trading_date(),
  field text not null,
  old_value text,
  new_value text,
  status text not null check (status in ('applied', 'scheduled', 'cancelled')),
  effective_date date,
  reason text
);
alter table settings_history enable row level security;
drop policy if exists "read own settings_history" on settings_history;
create policy "read own settings_history" on settings_history for select
  using ((select auth.uid()) = user_id);
create index if not exists idx_settings_history_user_time on settings_history (user_id, changed_at desc);

alter table account_settings add column if not exists change_reason text;          -- consumed by the trigger, never stored
alter table account_settings add column if not exists pending_changes jsonb;        -- {"daily_loss_limit": 600, ...}
alter table account_settings add column if not exists pending_effective_date date;

-- ---------------------------------------------------------------------------
-- Guard trigger: log every limit change; defer LOOSENING of the personal risk
-- limits (daily loss limit, risk per trade, max contracts) to the next trading
-- day. Tightening always applies immediately and cancels a scheduled loosening.
-- ---------------------------------------------------------------------------
create or replace function public.account_settings_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  td date := public.current_trading_date();
  eff date;
  applying boolean := coalesce(current_setting('app.applying_pending', true), '') = 'on';
  reason text := NEW.change_reason;
  pend jsonb;
  f text;
  ov numeric;
  nv numeric;
begin
  NEW.change_reason := null;
  if TG_OP = 'INSERT' then
    NEW.pending_changes := null;
    NEW.pending_effective_date := null;
    return NEW;
  end if;

  if not applying then
    -- Clients may cancel a schedule (set it to NULL) but never write one directly.
    if NEW.pending_changes is null and OLD.pending_changes is not null then
      insert into public.settings_history (user_id, field, old_value, new_value, status, effective_date, reason)
      select OLD.user_id, e.key, null, e.value #>> '{}', 'cancelled', OLD.pending_effective_date, reason
      from jsonb_each(OLD.pending_changes) as e;
    else
      NEW.pending_changes := OLD.pending_changes;
    end if;
    NEW.pending_effective_date := case when NEW.pending_changes is null then null else OLD.pending_effective_date end;
  end if;

  pend := coalesce(NEW.pending_changes, '{}'::jsonb);
  eff := td + 1;
  if extract(dow from eff) = 6 then eff := eff + 2;      -- Saturday -> Monday
  elsif extract(dow from eff) = 0 then eff := eff + 1;   -- Sunday -> Monday
  end if;

  foreach f in array array['daily_loss_limit', 'risk_per_trade_pct', 'max_contracts'] loop
    ov := (to_jsonb(OLD) ->> f)::numeric;
    nv := (to_jsonb(NEW) ->> f)::numeric;
    continue when nv is not distinct from ov;
    if not applying and public.is_looser_limit(ov, nv, f <> 'risk_per_trade_pct') then
      pend := pend || jsonb_build_object(f, nv);
      NEW := jsonb_populate_record(NEW, jsonb_build_object(f, ov));   -- keep the current limit today
      NEW.pending_effective_date := eff;
      insert into public.settings_history (user_id, field, old_value, new_value, status, effective_date, reason)
      values (OLD.user_id, f, ov::text, nv::text, 'scheduled', eff, reason);
    else
      pend := pend - f;
      insert into public.settings_history (user_id, field, old_value, new_value, status, effective_date, reason)
      values (OLD.user_id, f, ov::text, nv::text, 'applied', td, reason);
    end if;
  end loop;

  -- Other account rules: logged, never deferred (they come from the prop firm).
  foreach f in array array['starting_balance', 'trailing_drawdown', 'daily_profit_target', 'prop_firm', 'trailing_mode'] loop
    if (to_jsonb(OLD) ->> f) is distinct from (to_jsonb(NEW) ->> f) then
      insert into public.settings_history (user_id, field, old_value, new_value, status, effective_date, reason)
      values (OLD.user_id, f, to_jsonb(OLD) ->> f, to_jsonb(NEW) ->> f, 'applied', td, reason);
    end if;
  end loop;

  NEW.pending_changes := case when pend = '{}'::jsonb then null else pend end;
  if NEW.pending_changes is null then NEW.pending_effective_date := null; end if;
  return NEW;
end
$$;

drop trigger if exists account_settings_guard on account_settings;
create trigger account_settings_guard before insert or update on account_settings
  for each row execute function public.account_settings_guard();

-- Apply a scheduled loosening once its trading day arrives. Called by the app on
-- every page load (lib/riskInputs.ts) before reading the settings.
create or replace function public.apply_due_account_settings() returns void
language plpgsql security invoker set search_path = '' as $$
begin
  perform set_config('app.applying_pending', 'on', true);
  update public.account_settings s set
    daily_loss_limit = case when s.pending_changes ? 'daily_loss_limit' then (s.pending_changes ->> 'daily_loss_limit')::numeric else s.daily_loss_limit end,
    risk_per_trade_pct = case when s.pending_changes ? 'risk_per_trade_pct' then (s.pending_changes ->> 'risk_per_trade_pct')::numeric else s.risk_per_trade_pct end,
    max_contracts = case when s.pending_changes ? 'max_contracts' then (s.pending_changes ->> 'max_contracts')::numeric else s.max_contracts end,
    pending_changes = null,
    pending_effective_date = null,
    change_reason = 'Scheduled change took effect',
    updated_at = now()
  where s.user_id = (select auth.uid())
    and s.pending_effective_date is not null
    and s.pending_effective_date <= public.current_trading_date();
  perform set_config('app.applying_pending', 'off', true);
end
$$;

-- The guard is a trigger function only; it must not be callable through the API.
-- (Postgres checks EXECUTE when the trigger is created, not each time it fires.)
revoke execute on function public.account_settings_guard() from public, anon, authenticated;
