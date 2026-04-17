-- Run this in Supabase SQL Editor

-- Drop generated columns
alter table trades drop column gross_pnl;
alter table trades drop column net_pnl;

-- Add point_value (dollar value per 1 point move, default 1 for stocks/options/crypto)
alter table trades add column point_value numeric not null default 1;

-- Add stored gross_pnl and net_pnl as regular columns
alter table trades add column gross_pnl numeric not null default 0;
alter table trades add column net_pnl numeric not null default 0;
