import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import { DEFAULT_ACCOUNT, shiftDateISO, serverCurrentTradingDate } from '@/lib/risk'
import type { AccountSettings } from '@/lib/types'
import { FREQUENT_WINDOW_DAYS } from '@/lib/limits'
import PlanClient from './PlanClient'

export default async function PlanPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const uid = user!.id
  await supabase.rpc('apply_due_account_settings')

  // Trades from the history window, for "loosened after a red day" flags.
  const today = serverCurrentTradingDate()
  const since = shiftDateISO(today, -120)
  const [{ data: settings }, { data: plan }, { data: checks }, { data: rules }, { data: history }, { data: trades }] = await Promise.all([
    supabase.from('account_settings').select('*').eq('user_id', uid).maybeSingle(),
    supabase.from('trading_plan').select('plan_text, updated_at').eq('user_id', uid).maybeSingle(),
    supabase.from('pretrade_checks').select('*').eq('user_id', uid).order('sort_order'),
    supabase.from('rules').select('*').eq('user_id', uid).order('sort_order'),
    supabase.from('settings_history').select('*').eq('user_id', uid).order('changed_at', { ascending: false }).limit(200),
    supabase.from('trades').select('date, time, created_at, net_pnl').eq('user_id', uid).gte('date', since).not('net_pnl', 'is', null).limit(5000),
  ])
  const account: AccountSettings = settings ?? { ...DEFAULT_ACCOUNT, user_id: uid }

  return (
    <>
      <Header title="Trading Plan" />
      <div className="flex-1 overflow-y-auto p-8">
        <PlanClient
          userId={uid}
          account={account}
          planText={plan?.plan_text ?? ''}
          planUpdatedAt={plan?.updated_at ?? null}
          pretradeItems={checks ?? []}
          rules={rules ?? []}
          history={history ?? []}
          trades={trades ?? []}
          frequentCutoff={shiftDateISO(today, -(FREQUENT_WINDOW_DAYS - 1))}
        />
      </div>
    </>
  )
}
