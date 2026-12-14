-- More rules the journal checks on every logged trade (Trading Plan → "Rules the
-- journal checks"). Like the first set, nothing is blocked: trades that break one are
-- flagged afterwards, with what they cost.
--   max_loss_per_trade — a closed trade that lost more than this ($) broke it
--   reentry_minutes    — a trade opened sooner than this after a losing trade closed
--   entry_start/end    — entries outside this ET window (wraps past midnight when
--                        end < start); set both or neither
alter table trading_plan add column if not exists max_loss_per_trade numeric(10, 2)
  check (max_loss_per_trade is null or max_loss_per_trade > 0);
alter table trading_plan add column if not exists reentry_minutes smallint
  check (reentry_minutes is null or reentry_minutes between 1 and 240);
alter table trading_plan add column if not exists entry_start time;
alter table trading_plan add column if not exists entry_end time;
do $$ begin
  alter table trading_plan add constraint trading_plan_entry_window_check
    check ((entry_start is null) = (entry_end is null) and (entry_start is null or entry_start <> entry_end));
exception when duplicate_object then null;
end $$;
