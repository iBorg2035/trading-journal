-- Reject trades with a non-positive entry price at the database level.
-- The trade form already validates this, but the external Edge Signals scanner
-- wrote "[EDGE]" notes straight into `trades` as open positions with entry_price 0,
-- which showed up as phantom open trades. A check constraint blocks that from any
-- writer, including ones using the service-role key (which bypasses RLS).
-- Signals belong in `edge_signals`, not `trades`.
alter table trades drop constraint if exists trades_entry_price_positive;
alter table trades add constraint trades_entry_price_positive check (entry_price > 0);
