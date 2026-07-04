-- Some prop firms (Lucid) recalculate the trailing-drawdown high-water mark only at
-- end of day, not after every closed trade (Apex/Topstep-style). This flag lets the
-- risk math ratchet the floor at the right cadence for the configured firm.
-- Run this in the Supabase SQL Editor.

alter table account_settings
  add column if not exists trailing_mode text not null default 'intraday'
  check (trailing_mode in ('intraday', 'eod'));
