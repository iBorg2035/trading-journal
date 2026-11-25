import { getServerSupabase, getUser, getAccountContext } from '@/lib/session'
import { accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import { collapseCopies } from '@/lib/copies'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { serverCurrentTradingDate } from '@/lib/risk'
import CompareClient, { type CompareRow } from './CompareClient'

// Two date ranges side by side. Same trades as Analytics (newest 5,000, account view
// from the sidebar, copies once in the 'lead' view); ranges are picked client-side.
export default async function ComparePage() {
  const supabase = await getServerSupabase()
  const user = await getUser()
  const { selection } = await getAccountContext(user!.id)

  const { data } = await fetchAll((from, to) => supabase
    .from('trades')
    .select('date, time, net_pnl, gross_pnl, fees, side, symbol, session, account_id, entry_price')
    .eq('user_id', user!.id).match(accountMatch(selection))
    .not('net_pnl', 'is', null)
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, to), 5000)
  const rows = (data ?? []) as CompareRow[]
  const trades = selection === 'lead' ? collapseCopies(rows) : rows

  return (
    <>
      <Header title="Compare Ranges" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        {rows.length === 5000 && (
          <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Using your most recent 5,000 trades.</p>
        )}
        <CompareClient trades={trades} today={serverCurrentTradingDate()} />
      </div>
    </>
  )
}
