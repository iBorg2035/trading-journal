-- Trading Journal Schema
-- Run this in Supabase SQL editor

-- Enable UUID extension
create extension if not exists "uuid-ossp";

-- Trades
create table trades (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references auth.users not null,
  date date not null,
  time time,
  symbol text not null,
  asset_type text not null check (asset_type in ('options', 'futures', 'stocks', 'crypto', 'bets')),
  side text not null check (side in ('long', 'short')),
  -- Options specific
  option_type text check (option_type in ('call', 'put', 'spread')),
  strike numeric,
  expiration date,
  -- Execution
  entry_price numeric not null default 0,
  entry_qty numeric not null default 1,
  exit_price numeric not null default 0,
  exit_qty numeric not null default 1,
  fees numeric not null default 0,
  -- Computed (stored for fast queries)
  gross_pnl numeric generated always as (
    case
      when side = 'long' then (exit_price - entry_price) * exit_qty
      else (entry_price - exit_price) * exit_qty
    end
  ) stored,
  net_pnl numeric generated always as (
    case
      when side = 'long' then (exit_price - entry_price) * exit_qty - fees
      else (entry_price - exit_price) * exit_qty - fees
    end
  ) stored,
  -- Reflect
  strategy text,
  emotion text check (emotion in ('great', 'good', 'neutral', 'bad', 'terrible')),
  exit_reason text,
  playbook text,
  notes text,
  -- Metadata
  created_at timestamptz default now()
);

-- Journal entries (one per day)
create table journal_entries (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references auth.users not null,
  date date not null,
  mood int check (mood between 1 and 5),
  sleep_hrs numeric,
  market_conditions text,
  notes text,
  created_at timestamptz default now(),
  unique (user_id, date)
);

-- Rules checklist items
create table rules (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references auth.users not null,
  name text not null,
  sort_order int default 0,
  created_at timestamptz default now()
);

-- Which rules were followed per journal day
create table journal_rules (
  id uuid primary key default uuid_generate_v4(),
  journal_entry_id uuid references journal_entries on delete cascade not null,
  rule_id uuid references rules on delete cascade not null,
  followed boolean not null default false,
  unique (journal_entry_id, rule_id)
);

-- RLS: each user only sees their own data
alter table trades enable row level security;
alter table journal_entries enable row level security;
alter table rules enable row level security;
alter table journal_rules enable row level security;

create policy "own trades" on trades for all using (auth.uid() = user_id);
create policy "own journal" on journal_entries for all using (auth.uid() = user_id);
create policy "own rules" on rules for all using (auth.uid() = user_id);
create policy "own journal_rules" on journal_rules for all
  using (exists (
    select 1 from journal_entries je
    where je.id = journal_entry_id and je.user_id = auth.uid()
  ));
