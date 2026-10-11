import { createClient } from '@/lib/supabase/server'
import { accountContext, accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import ReplayClient, { type ReplayTrade } from './ReplayClient'

const FIELDS = 'id, date, time, exit_time, symbol, side, entry_price, exit_price, stop_loss, take_profit, net_pnl, exit_qty, strategy, setup_tags'

export default async function ReplayPage({ searchParams }: { searchParams: Promise<{ day?: string; trade?: string; kind?: string; start?: string }> }) {
  const params = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { selection } = await accountContext(supabase, user!.id)

  const [{ data: live }, { data: tests }, { data: days }] = await Promise.all([
    supabase.from('trades').select(FIELDS).eq('user_id', user!.id).match(accountMatch(selection))
      .not('net_pnl', 'is', null).order('date', { ascending: false }).limit(5000),
    supabase.from('backtest_trades').select(FIELDS).eq('user_id', user!.id).is('deleted_at', null)
      .order('date', { ascending: false }).limit(5000),
    // Which trading days have 1-minute data (only the dates, not the bars).
    supabase.from('market_days').select('trading_day').eq('symbol', 'MNQ').order('trading_day').limit(10000),
  ])

  const trades: ReplayTrade[] = [
    ...(live ?? []).map(t => ({ ...t, kind: 'live' as const })),
    ...(tests ?? []).map(t => ({ ...t, kind: 'backtest' as const })),
  ]

  return (
    <>
      <Header title="Replay" />
      <div className="flex-1 overflow-y-auto p-6">
        <ReplayClient
          trades={trades}
          availableDays={(days ?? []).map(d => d.trading_day as string)}
          initialDay={params.day && /^\d{4}-\d{2}-\d{2}$/.test(params.day) ? params.day : null}
          initialTradeId={params.trade ?? null}
          initialKind={params.kind === 'live' || params.kind === 'backtest' ? params.kind : null}
          initialStart={params.start ?? null}
        />
      </div>
    </>
  )
}
