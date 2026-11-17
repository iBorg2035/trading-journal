import { getServerSupabase, getUser } from '@/lib/session'
import Header from '@/components/Header'
import NotebookClient from './NotebookClient'

export default async function NotebookPage() {
  const supabase = await getServerSupabase()
  const user = await getUser()
  const uid = user!.id

  // Not account-scoped — same as journal_entries/trading_plan. A quick scratch
  // note isn't tied to one prop account.
  const { data: entries, error } = await supabase
    .from('notebook_entries')
    .select('*')
    .eq('user_id', uid)
    .order('created_at', { ascending: false })
    .limit(1000)

  return (
    <>
      <Header title="Notebook" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        {error && (
          <div className="mb-4 px-4 py-3 rounded-lg text-sm" style={{ background: 'rgba(248,113,113,0.1)', border: '1px solid var(--red)', color: 'var(--red)' }}>
            Could not load your notes: {error.message}. This usually means a database migration hasn&apos;t been run yet — check the Supabase SQL Editor for <code>supabase/migrations/20261117000000_notebook.sql</code>.
          </div>
        )}
        <NotebookClient userId={uid} initialEntries={entries ?? []} />
      </div>
    </>
  )
}
