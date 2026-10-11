-- A backtest trade can exist only once: same symbol, date, entry time, side, prices
-- and size = the same trade (e.g. re-importing a TradingView replay export, or a
-- double-clicked Import). Soft-deleted rows are excluded so a trade you just deleted
-- can be re-imported. The importer also skips these up front; this is the backstop.
create unique index if not exists backtest_trades_no_duplicates
  on backtest_trades (user_id, symbol, date, time, side, entry_price, exit_price, exit_qty)
  where deleted_at is null;
