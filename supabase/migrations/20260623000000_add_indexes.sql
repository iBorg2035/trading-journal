-- Indexes for common query patterns
create index if not exists idx_trades_user_date on trades (user_id, date desc);
create index if not exists idx_journal_entries_user_date on journal_entries (user_id, date);
create index if not exists idx_rules_user_sort on rules (user_id, sort_order);
