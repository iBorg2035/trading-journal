-- Open-position support: a trade journaled at entry has no exit yet. NULL exit_price
-- marks a position as open; gross/net P&L stay NULL until it closes so open trades
-- never pollute win-rate/expectancy/drawdown math (which filters on net_pnl).
-- Run this in the Supabase SQL Editor.

alter table trades alter column exit_price drop not null;
alter table trades alter column exit_qty drop not null;
alter table trades alter column gross_pnl drop not null;
alter table trades alter column net_pnl drop not null;

-- Also drop the misleading defaults: an INSERT that omits the exit must produce an
-- OPEN trade (NULLs), not a phantom closed trade at price 0 with $0 P&L.
alter table trades alter column exit_price drop default;
alter table trades alter column exit_qty drop default;
alter table trades alter column gross_pnl drop default;
alter table trades alter column net_pnl drop default;
