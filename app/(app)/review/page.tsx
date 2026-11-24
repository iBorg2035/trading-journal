import { getServerSupabase, getUser, getAccountContext } from '@/lib/session'
import { accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import { tradingDate, shiftDateISO } from '@/lib/risk'
import ReviewClient from './ReviewClient'
import { collapseCopies } from '@/lib/copies'
import { fetchAll } from '@/lib/supabase/fetchAll'

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const params = await searchParams
  const supabase = await getServerSupabase()
  const user = await getUser()
  const { selection } = await getAccountContext(user!.id)

  // Default to the current month in US-Eastern (trading) time — the server clock is
  // UTC, which is already "next month" on month-end evenings ET and would open the
  // review on an empty month. Validate the param: garbage like ?month=NaN-13 would
  // otherwise render an 'undefined NaN' page with broken navigation.
  const etToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const monthParam = params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month)
    ? params.month
    : etToday.slice(0, 7)
  const [yearStr, monStr] = monthParam.split('-')
  const year = parseInt(yearStr, 10)
  const mon = parseInt(monStr, 10) - 1
  const from = `${yearStr}-${monStr}-01`
  const lastDay = new Date(year, mon + 1, 0).getDate()
  const to = `${yearStr}-${monStr}-${String(lastDay).padStart(2, '0')}`

  // Grouped by TRADING day (18:00 ET rollover), like Dashboard/Trades/Analytics/
  // Calendar: fetch from the day before the month so the evening session that opens
  // day 1 is included, then re-date each trade to its trading day and keep the month.
  // (A trade on the month's last evening belongs to next month's first day.) Safe to
  // re-date here: the Review page only reads trades, it never edits them.
  const [{ data: rawTrades }, { data: journal }] = await Promise.all([
    // Paged (fetchAll): PostgREST caps each request at 1,000 rows; 'id' is the
    // unique tiebreaker paging needs.
    fetchAll((rFrom, rTo) => supabase
      .from('trades')
      .select('*')
      .eq('user_id', user!.id).match(accountMatch(selection))
      .not('net_pnl', 'is', null)
      .gte('date', shiftDateISO(from, -1))
      .lte('date', to)
      .order('date', { ascending: true })
      .order('time', { ascending: true, nullsFirst: true })
      .order('created_at', { ascending: true })
      .order('id')
      .range(rFrom, rTo), 20000),
    supabase
      .from('journal_entries')
      .select('*')
      .eq('user_id', user!.id)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true }),
  ])

  // 'lead' view: copy-traded fills on other accounts counted once (lib/copies).
  const trades = (selection === 'lead' ? collapseCopies(rawTrades ?? []) : rawTrades ?? [])
    .map(t => ({ ...t, date: tradingDate(t.date, t.time) }))
    .filter(t => t.date >= from && t.date <= to)

  return (
    <>
      <Header title="Monthly Review" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        <ReviewClient trades={trades} journal={journal ?? []} month={monthParam} />
      </div>
    </>
  )
}
