-- 1. Tag trades with the edge(s) they were taken on, so the Edges page can show
--    whether each edge actually pays for you. Values are edge_signals.tool keys
--    (e.g. 'weekend_gap'); an empty array means "no edge" (the baseline).
alter table trades add column if not exists edges text[] not null default '{}';

-- 2. edge_signals was writable by anyone holding the public anon key ("anon can
--    insert", with check true) and readable by anyone. The scanner that wrote it
--    stopped on 2026-09-09; the page only reads it as signed-in users. Drop the
--    public insert and limit reads to signed-in users. A revived scanner should
--    write with the service-role key (which bypasses RLS), not the anon key.
do $$ begin
  if to_regclass('public.edge_signals') is not null then
    drop policy if exists "anon can insert edge_signals" on edge_signals;
    drop policy if exists "anon can read edge_signals" on edge_signals;
    drop policy if exists "signed-in users read edge_signals" on edge_signals;
    create policy "signed-in users read edge_signals" on edge_signals for select
      to authenticated using (true);
  end if;
end $$;
