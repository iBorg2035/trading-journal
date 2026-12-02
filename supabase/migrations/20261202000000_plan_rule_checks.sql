-- Rules the journal checks on every logged trade (Trading Plan → "Rules the journal
-- checks"). Nothing is blocked: trades that break a rule are flagged afterwards, with
-- what they cost. The account limits it also checks (daily loss limit, max
-- contracts) already live on `accounts`.
alter table trading_plan add column if not exists blocked_sessions text[] not null default '{}';
alter table trading_plan add column if not exists max_trades_per_day smallint
  check (max_trades_per_day is null or max_trades_per_day > 0);
alter table trading_plan add column if not exists max_losses_in_row smallint
  check (max_losses_in_row is null or max_losses_in_row > 0);
-- Trades from this trading day on are checked against the rules above (null = all).
alter table trading_plan add column if not exists rules_from date;
