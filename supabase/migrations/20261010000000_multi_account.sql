-- Multiple trading accounts (e.g. an Apex performance account + an Apex eval).
-- Each account carries its own risk rules; trades, limit history and the
-- next-day loosening rule are per account. account_settings (one row per user)
-- is superseded and left in place, unused, as a record of the old setup.

create table if not exists accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  name text not null,                     -- as the firm's dashboard shows it, e.g. PA-APEX-655162-01
  broker_account text,                    -- as the platform shows it, e.g. PAAPEX6551620000001 (Tradovate)
  kind text not null default 'evaluation' check (kind in ('evaluation', 'performance', 'personal')),
  status text not null default 'active' check (status in ('active', 'passed', 'failed', 'closed')),
  sort_order int not null default 0,
  expires_on date,
  profit_target numeric check (profit_target is null or profit_target >= 0), -- eval target, e.g. $3,000
  -- Risk rules (same meaning as the old account_settings columns)
  starting_balance numeric not null default 50000,
  prop_firm text,
  daily_loss_limit numeric check (daily_loss_limit is null or daily_loss_limit >= 0),
  daily_profit_target numeric check (daily_profit_target is null or daily_profit_target >= 0),
  trailing_drawdown numeric check (trailing_drawdown is null or trailing_drawdown >= 0),
  trailing_locks_at_initial boolean not null default true,
  trailing_lock_offset numeric not null default 0, -- Apex stops trailing at start + $100
  trailing_mode text not null default 'intraday' check (trailing_mode in ('intraday', 'eod')),
  max_contracts numeric check (max_contracts is null or max_contracts >= 0),
  risk_per_trade_pct numeric not null default 1 check (risk_per_trade_pct >= 0),
  eval_start_date date,
  change_reason text,
  pending_changes jsonb,
  pending_effective_date date,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table accounts enable row level security;
drop policy if exists "own accounts" on accounts;
create policy "own accounts" on accounts for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create index if not exists idx_accounts_user on accounts (user_id, sort_order);

alter table trades add column if not exists account_id uuid references accounts on delete set null;
create index if not exists idx_trades_account_date on trades (account_id, date desc);

alter table settings_history add column if not exists account_id uuid references accounts on delete cascade;
create index if not exists idx_settings_history_account on settings_history (account_id, changed_at desc);

-- ---------------------------------------------------------------------------
-- Guard trigger, now on accounts: log every rule change, defer LOOSENING of the
-- personal limits to the next trading day (same behavior as before).
-- ---------------------------------------------------------------------------
create or replace function public.accounts_guard() returns trigger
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
  NEW.updated_at := now();
  if TG_OP = 'INSERT' then
    NEW.pending_changes := null;
    NEW.pending_effective_date := null;
    return NEW;
  end if;

  if not applying then
    if NEW.pending_changes is null and OLD.pending_changes is not null then
      insert into public.settings_history (user_id, account_id, field, old_value, new_value, status, effective_date, reason)
      select OLD.user_id, OLD.id, e.key, null, e.value #>> '{}', 'cancelled', OLD.pending_effective_date, reason
      from jsonb_each(OLD.pending_changes) as e;
    else
      NEW.pending_changes := OLD.pending_changes;
    end if;
    NEW.pending_effective_date := case when NEW.pending_changes is null then null else OLD.pending_effective_date end;
  end if;

  pend := coalesce(NEW.pending_changes, '{}'::jsonb);
  eff := td + 1;
  if extract(dow from eff) = 6 then eff := eff + 2;
  elsif extract(dow from eff) = 0 then eff := eff + 1;
  end if;

  foreach f in array array['daily_loss_limit', 'risk_per_trade_pct', 'max_contracts'] loop
    ov := (to_jsonb(OLD) ->> f)::numeric;
    nv := (to_jsonb(NEW) ->> f)::numeric;
    continue when nv is not distinct from ov;
    if not applying and public.is_looser_limit(ov, nv, f <> 'risk_per_trade_pct') then
      pend := pend || jsonb_build_object(f, nv);
      NEW := jsonb_populate_record(NEW, jsonb_build_object(f, ov));
      NEW.pending_effective_date := eff;
      insert into public.settings_history (user_id, account_id, field, old_value, new_value, status, effective_date, reason)
      values (OLD.user_id, OLD.id, f, ov::text, nv::text, 'scheduled', eff, reason);
    else
      pend := pend - f;
      insert into public.settings_history (user_id, account_id, field, old_value, new_value, status, effective_date, reason)
      values (OLD.user_id, OLD.id, f, ov::text, nv::text, 'applied', td, reason);
    end if;
  end loop;

  foreach f in array array['starting_balance', 'trailing_drawdown', 'trailing_lock_offset', 'daily_profit_target', 'profit_target', 'prop_firm', 'trailing_mode', 'status', 'name'] loop
    if (to_jsonb(OLD) ->> f) is distinct from (to_jsonb(NEW) ->> f) then
      insert into public.settings_history (user_id, account_id, field, old_value, new_value, status, effective_date, reason)
      values (OLD.user_id, OLD.id, f, to_jsonb(OLD) ->> f, to_jsonb(NEW) ->> f, 'applied', td, reason);
    end if;
  end loop;

  NEW.pending_changes := case when pend = '{}'::jsonb then null else pend end;
  if NEW.pending_changes is null then NEW.pending_effective_date := null; end if;
  return NEW;
end
$$;
revoke execute on function public.accounts_guard() from public, anon, authenticated;

drop trigger if exists accounts_guard on accounts;
create trigger accounts_guard before insert or update on accounts
  for each row execute function public.accounts_guard();

-- The old single-row settings no longer drive anything.
drop trigger if exists account_settings_guard on account_settings;

create or replace function public.apply_due_account_settings() returns void
language plpgsql security invoker set search_path = '' as $$
begin
  perform set_config('app.applying_pending', 'on', true);
  update public.accounts a set
    daily_loss_limit = case when a.pending_changes ? 'daily_loss_limit' then (a.pending_changes ->> 'daily_loss_limit')::numeric else a.daily_loss_limit end,
    risk_per_trade_pct = case when a.pending_changes ? 'risk_per_trade_pct' then (a.pending_changes ->> 'risk_per_trade_pct')::numeric else a.risk_per_trade_pct end,
    max_contracts = case when a.pending_changes ? 'max_contracts' then (a.pending_changes ->> 'max_contracts')::numeric else a.max_contracts end,
    pending_changes = null,
    pending_effective_date = null,
    change_reason = 'Scheduled change took effect'
  where a.user_id = (select auth.uid())
    and a.pending_effective_date is not null
    and a.pending_effective_date <= public.current_trading_date();
  perform set_config('app.applying_pending', 'off', true);
end
$$;
