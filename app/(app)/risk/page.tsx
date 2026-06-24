import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import { DEFAULT_ACCOUNT } from '@/lib/risk'
import type { AccountSettings } from '@/lib/types'
import RiskClient from './RiskClient'

export default async function RiskPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const [{ data: settings }, { data: trades }] = await Promise.all([
    supabase.from('account_settings').select('*').eq('user_id', user!.id).maybeSingle(),
    supabase
      .from('trades')
      .select('date, time, created_at, net_pnl')
      .eq('user_id', user!.id)
      .order('date', { ascending: true })
      .order('time', { ascending: true, nullsFirst: true })
      .order('created_at', { ascending: true })
      .limit(5000),
  ])

  const account: AccountSettings = settings ?? { ...DEFAULT_ACCOUNT, user_id: user!.id }

  return (
    <>
      <Header title="Risk" />
      <div className="flex-1 overflow-y-auto p-8">
        <RiskClient trades={trades ?? []} account={account} configured={!!settings} />
      </div>
    </>
  )
}
