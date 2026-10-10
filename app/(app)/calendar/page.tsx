import { createClient } from '@/lib/supabase/server'
import { accountContext, accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import CalendarClient from './CalendarClient'

export default async function CalendarPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { selection } = await accountContext(supabase, user!.id)

  // Ordered newest-first: an UNORDERED limit lets Postgres return an arbitrary 5000
  // rows once the account outgrows the cap — random days would show wrong totals
  // that change between reloads.
  const { data: trades } = await supabase
    .from('trades')
    .select('date, net_pnl, gross_pnl, fees')
    .eq('user_id', user!.id).match(accountMatch(selection))
    .not('net_pnl', 'is', null)
    .order('date', { ascending: false })
    .limit(5000)

  return (
    <>
      <Header title="Calendar" />
      <div className="flex-1 overflow-y-auto p-8">
        <CalendarClient trades={trades ?? []} />
      </div>
    </>
  )
}
