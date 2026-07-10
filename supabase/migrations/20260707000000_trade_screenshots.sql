-- Tie screenshots to individual trades. NULL trade_id = day-level screenshot (the
-- existing behavior); deleting a trade demotes its screenshots back to day level
-- rather than destroying the evidence.
-- Run this in the Supabase SQL Editor.

alter table journal_screenshots
  add column if not exists trade_id uuid references trades(id) on delete set null;

create index if not exists journal_screenshots_trade_id_idx
  on journal_screenshots(trade_id);
