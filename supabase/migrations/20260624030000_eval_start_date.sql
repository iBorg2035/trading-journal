-- Add eval_start_date to account_settings so the Risk page only shows trades
-- from the current evaluation period. Old trades stay in the DB for full-history
-- analytics. A "New Eval" button on Settings resets this to today.
-- Run this in the Supabase SQL Editor.

alter table account_settings
  add column if not exists eval_start_date date;
