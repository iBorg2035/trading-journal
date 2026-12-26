-- Reports: write-ups of the tests run on the owner's trades and on market data, shown on
-- the Reports tab. They hold personal results, so the text lives here, private to its
-- owner, and never in the code. The journal only reads them; they are written with the
-- service role (SQL Editor). The weekly backup picks this table up by itself (user_id).
-- Safe to re-run.
create table if not exists reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'), -- the page's address
  position integer not null default 0,                          -- order on the tab
  topic text not null,                                          -- heading it's listed under
  title text not null,
  summary text not null,                                        -- the answer, in a sentence or two
  body text not null,                                           -- see lib/reports.ts for the formatting it takes
  tested_on date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, slug)
);
alter table reports enable row level security;
drop policy if exists "own reports" on reports;
create policy "own reports" on reports for select to authenticated using ((select auth.uid()) = user_id);
revoke all on reports from anon, authenticated;
grant select on reports to authenticated;
grant all on reports to service_role;
