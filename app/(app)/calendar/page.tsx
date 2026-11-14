import { createClient } from '@/lib/supabase/server'
import { accountContext, accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import CalendarClient from './CalendarClient'
import { fetchAll } from '@/lib/supabase/fetchAll'

export default async function CalendarPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { selection } = await accountContext(supabase, user!.id)

  // Ordered newest-first: an UNORDERED limit lets Postgres return an arbitrary 5000
  // rows once the account outgrows the cap — random days would show wrong totals
  // that change between reloads.
  // Paged via fetchAll: PostgREST returns at most 1,000 rows per request, so a bare
  // .limit(5000) silently stopped at 1,000. 'id' is the unique tiebreaker paging needs.
  const { data: trades } = await fetchAll((from, to) => supabase
    .from('trades')
    .select('date, net_pnl, gross_pnl, fees')
    .eq('user_id', user!.id).match(accountMatch(selection))
    .not('net_pnl', 'is', null)
    .order('date', { ascending: false })
    .order('id')
    .range(from, to), 5000)

  // Today in US-Eastern time (server runs in UTC) — same pattern as the journal page.
  // ('en-CA' formats as YYYY-MM-DD.)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

  return (
    <>
      <Header title="Calendar" />
      <div className="flex-1 overflow-y-auto p-8">
        <CalendarClient trades={trades ?? []} today={today} />
      </div>
    </>
  )
}
