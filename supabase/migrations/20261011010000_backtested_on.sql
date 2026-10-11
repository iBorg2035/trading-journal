-- The day you actually DID the backtest (your replay session), separate from `date`
-- (the historical market day being replayed). Drives the Backtest page's Period
-- filter and the daily-goal counter. Defaults to today in US-Eastern; editable.
alter table backtest_trades add column if not exists backtested_on date;
update backtest_trades set backtested_on = (created_at at time zone 'America/New_York')::date where backtested_on is null;
alter table backtest_trades alter column backtested_on set default ((now() at time zone 'America/New_York')::date);
alter table backtest_trades alter column backtested_on set not null;
create index if not exists idx_backtest_trades_user_backtested_on on backtest_trades (user_id, backtested_on desc);
