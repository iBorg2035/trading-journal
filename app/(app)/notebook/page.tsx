import { getServerSupabase, getUser } from '@/lib/session'
import Header from '@/components/Header'
import NotebookClient from './NotebookClient'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { etCalendarDate } from '@/lib/risk'

export default async function NotebookPage() {
  const supabase = await getServerSupabase()
  const user = await getUser()
  const uid = user!.id

  // Not account-scoped — same as journal_entries/trading_plan. A quick scratch
  // note isn't tied to one prop account.
  // Paged (fetchAll): PostgREST caps each request at 1,000 rows, so a single
  // .limit(1000) silently dropped everything older. 'id' is the unique tiebreaker.
  const { data: entries, error } = await fetchAll((from, to) => supabase
    .from('notebook_entries')
    .select('*')
    .eq('user_id', uid)
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, to), 20000)

  return (
    <>
      <Header title="Notebook" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        {error && (
          <div className="mb-4 px-4 py-3 rounded-lg text-sm" style={{ background: 'rgba(248,113,113,0.1)', border: '1px solid var(--red)', color: 'var(--red)' }}>
            Could not load your notes: {error.message}. This usually means a database migration hasn&apos;t been run yet — check the Supabase SQL Editor for <code>supabase/migrations/20261117000000_notebook.sql</code>.
          </div>
        )}
        {/* "Today" (ET calendar date) is computed here so server and browser render the
            same heading; the client keeps it current afterwards. */}
        <NotebookClient userId={uid} initialEntries={entries} today={etCalendarDate()} loadError={!!error} />
      </div>
    </>
  )
}
