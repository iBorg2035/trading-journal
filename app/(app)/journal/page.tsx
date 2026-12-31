import { getServerSupabase, getUser, readForView } from '@/lib/session'
import { accountMatch } from '@/lib/accounts'
import type { JournalEntry } from '@/lib/types'
import Header from '@/components/Header'
import JournalClient from './JournalClient'
import { loadRuleChecks } from '@/lib/ruleChecks'
import { fetchAll } from '@/lib/supabase/fetchAll'

export default async function JournalPage({ searchParams }: { searchParams: Promise<{ date?: string; focus?: string }> }) {
  const params = await searchParams
  const supabase = await getServerSupabase()
  const user = await getUser()

  // "Today" in US-Eastern trading time, not server UTC — toISOString() rolls to
  // tomorrow from 8pm ET onward, which would open the journal on the wrong day and
  // save evening reflections under tomorrow's date. ('en-CA' formats as YYYY-MM-DD.)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  // Deep links from Monthly Review land on a specific day.
  const initialDate = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : today

  // Full trade rows — the day view opens trades in the trade modal for edit/close.
  // Open positions (net_pnl NULL) are part of the day's activity, so no closed filter.
  // Paged (fetchAll): PostgREST caps each request at 1,000 rows, so a bare
  // .limit(5000) silently truncated. Each query ends on a unique 'id' tiebreaker
  // so pages neither overlap nor skip.
  const reading = fetchAll<JournalEntry>((from, to) => supabase.from('journal_entries').select('*').eq('user_id', user!.id)
    .order('date', { ascending: false }).order('id').range(from, to), 5000)
  const [{ data: entries }, { rules, days: ruleDays }, { data: { data: trades } }, { data: screenshots }, { data: notes, error: notesError }] = await Promise.all([
    reading,
    loadRuleChecks(supabase, user!.id, reading),
    // Newest days first so the 5,000 cap drops the oldest history, not today; within
    // a day time-ascending (nulls first) — the day view lists trades in this order.
    readForView(user!.id, view => fetchAll((from, to) => supabase.from('trades').select('*').eq('user_id', user!.id).match(accountMatch(view))
      .order('date', { ascending: false })
      .order('time', { ascending: true, nullsFirst: true })
      .order('created_at', { ascending: true })
      .order('id')
      .range(from, to), 5000)),
    // created_at within a day keeps screenshots in upload order (new uploads append).
    fetchAll((from, to) => supabase.from('journal_screenshots').select('*').eq('user_id', user!.id)
      .order('date', { ascending: false }).order('created_at', { ascending: true }).order('id').range(from, to), 5000),
    // Notebook notes (the section at the bottom). Not account-scoped, like journal entries.
    fetchAll((from, to) => supabase.from('notebook_entries').select('*').eq('user_id', user!.id)
      .order('created_at', { ascending: false }).order('id').range(from, to), 20000),
  ])

  return (
    <>
      <Header title="Journal" />
      <div className="flex-1 overflow-hidden">
        <JournalClient
          key={`${initialDate}-${params.focus ?? ''}`}
          userId={user!.id}
          entries={entries ?? []}
          rules={rules}
          ruleDays={ruleDays}
          trades={trades ?? []}
          screenshots={screenshots ?? []}
          today={today}
          initialDate={initialDate}
          notes={notes ?? []}
          notesError={!!notesError}
          focusNotebook={params.focus === 'notebook'}
          notesRenderId={crypto.randomUUID()}
        />
      </div>
    </>
  )
}
