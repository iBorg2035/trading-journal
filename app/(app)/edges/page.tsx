import { createClient } from '@/lib/supabase/server'
import { accountContext, accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import EdgesClient from './EdgesClient'

export default async function EdgesPage() {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  const { selection } = await accountContext(supabase, user!.id)
  const [{ data: signals }, { data: trades }] = await Promise.all([
    supabase
      .from('edge_signals')
      .select('id, date, tool, display_name, signal_type, side, strategy, raw_output, vix, created_at')
      .order('created_at', { ascending: false })
      .limit(200),
    // Closed trades only — an open position has no result to credit to its edge.
    supabase
      .from('trades')
      .select('edges, net_pnl')
      .eq('user_id', user!.id).match(accountMatch(selection))
      .not('net_pnl', 'is', null)
      .limit(5000),
  ])

  return (
    <>
      <Header title="Edge Signals" />
      <div className="flex-1 overflow-y-auto p-8">
        <EdgesClient signals={signals ?? []} trades={trades ?? []} />
      </div>
    </>
  )
}
