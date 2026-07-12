import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import BacktestClient from './BacktestClient'

export default async function BacktestPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  // Entirely separate table from `trades` — never touches the live prop-eval data.
  const { data: backtests } = await supabase
    .from('backtest_trades')
    .select('*')
    .eq('user_id', user!.id)
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(5000)

  return (
    <>
      <Header title="Backtest" />
      <div className="flex-1 overflow-y-auto p-8">
        <BacktestClient backtests={backtests ?? []} />
      </div>
    </>
  )
}
