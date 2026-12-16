import { getServerSupabase, getUser, getAccountContext, getMarketCalendar } from '@/lib/session'
import { newsOnly } from '@/lib/marketCalendar'
import { loadQuietDaysShared } from '@/lib/marketSignals'
import UpcomingMarketEvents from '@/components/UpcomingMarketEvents'
import { accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import CalendarClient from './CalendarClient'
import { collapseCopies } from '@/lib/copies'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { noteDay } from '@/lib/notebook'

export default async function CalendarPage() {
  const supabase = await getServerSupabase()
  const user = await getUser()
  const [{ selection }, { calendar, health }, quietDays] = await Promise.all([getAccountContext(user!.id), getMarketCalendar(), loadQuietDaysShared(supabase)])

  // Ordered newest-first: an UNORDERED limit lets Postgres return an arbitrary 5000
  // rows once the account outgrows the cap — random days would show wrong totals
  // that change between reloads.
  // Paged via fetchAll: PostgREST returns at most 1,000 rows per request, so a bare
  // .limit(5000) silently stopped at 1,000. 'id' is the unique tiebreaker paging needs.
  const [{ data: trades }, { data: notes }, { data: shots }] = await Promise.all([fetchAll((from, to) => supabase
    .from('trades')
    .select('date, time, net_pnl, gross_pnl, fees, symbol, side, entry_price, account_id')
    .eq('user_id', user!.id).match(accountMatch(selection))
    .not('net_pnl', 'is', null)
    .order('date', { ascending: false })
    .order('id')
    .range(from, to), 5000),
    // Days with notebook notes or journal screenshots get a link to that day's Notebook.
    fetchAll((from, to) => supabase.from('notebook_entries').select('id, created_at').eq('user_id', user!.id)
      .order('created_at', { ascending: false }).order('id').range(from, to), 20000),
    fetchAll((from, to) => supabase.from('journal_screenshots').select('id, date').eq('user_id', user!.id)
      .order('date', { ascending: false }).order('id').range(from, to), 5000),
  ])
  const noteDays = [...new Set([
    ...(notes ?? []).map(n => noteDay(n.created_at as string)),
    ...(shots ?? []).map(s => s.date as string),
  ])]

  // Today in US-Eastern time (server runs in UTC) — same pattern as the journal page.
  // ('en-CA' formats as YYYY-MM-DD.)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

  return (
    <>
      <Header title="Calendar" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        <CalendarClient trades={selection === 'lead' ? collapseCopies(trades ?? []) : trades ?? []} today={today} calendar={newsOnly(calendar)} noteDays={noteDays} quietDays={quietDays} />
        {/* High-impact releases and holidays ahead (below the P&L calendar). */}
        <div className="mt-6">
          <UpcomingMarketEvents calendar={calendar} health={health} today={today} />
        </div>
      </div>
    </>
  )
}
