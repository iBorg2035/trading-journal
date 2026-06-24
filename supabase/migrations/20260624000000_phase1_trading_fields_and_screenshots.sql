-- Phase 1: New trade fields for day trading analytics
-- Run this in Supabase SQL Editor

-- Stop loss and take profit for R-multiple calculations
alter table trades add column if not exists stop_loss numeric;
alter table trades add column if not exists take_profit numeric;

-- Exit time to calculate trade duration alongside existing entry time
alter table trades add column if not exists exit_time time;

-- Session tagging (pre-market, RTH, after-hours, overnight)
alter table trades add column if not exists session text check (session in ('pre-market', 'rth', 'after-hours', 'overnight'));

-- Setup tags (comma-separated free-text: "VWAP reclaim", "opening range breakout", etc.)
alter table trades add column if not exists setup_tags text;

-- Journal screenshots storage
create table if not exists journal_screenshots (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references auth.users not null,
  journal_entry_id uuid references journal_entries on delete cascade,
  date date not null,
  storage_path text not null,
  filename text not null,
  caption text,
  created_at timestamptz default now()
);

alter table journal_screenshots enable row level security;

create policy "own screenshots" on journal_screenshots for all
  using (auth.uid() = user_id);

-- Create storage bucket for screenshots (run via Supabase dashboard or SQL)
insert into storage.buckets (id, name, public)
values ('journal-screenshots', 'journal-screenshots', false)
on conflict (id) do nothing;

-- Storage RLS: users can only manage their own folder
create policy "Users upload own screenshots"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'journal-screenshots'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Users view own screenshots"
on storage.objects for select
to authenticated
using (
  bucket_id = 'journal-screenshots'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Users delete own screenshots"
on storage.objects for delete
to authenticated
using (
  bucket_id = 'journal-screenshots'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- Index for screenshot lookups
create index if not exists idx_journal_screenshots_user_date on journal_screenshots (user_id, date);
