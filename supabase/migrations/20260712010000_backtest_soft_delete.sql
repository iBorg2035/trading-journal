-- Soft-delete for backtest trades: deleting no longer removes the row outright.
-- NULL deleted_at = active (shows in the normal log); a timestamp = deleted, hidden
-- from the normal log but still recoverable for 1 hour via the "Recently Deleted"
-- panel. This replaces a client-side timer-based undo (which died if the tab closed
-- before it fired) with something that actually survives navigation/reload.
-- Run this in the Supabase SQL Editor.

alter table backtest_trades add column if not exists deleted_at timestamptz;

create index if not exists idx_backtest_trades_deleted_at on backtest_trades (user_id, deleted_at);
