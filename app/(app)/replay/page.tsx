import { getServerSupabase, getUser, getAccountContext, ownerPage } from '@/lib/session'
import { accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import ReplayClient, { type ReplayTrade } from './ReplayClient'
import { fetchAll } from '@/lib/supabase/fetchAll'

// Every trading day that has 1-minute data (dates only). Supabase returns at most
// 1,000 rows per request, so page through — a single request silently stopped at
// 2025-03-20 and greyed out every later day.
async function loadAvailableDays(supabase: Awaited<ReturnType<typeof getServerSupabase>>): Promise<string[]> {
  const out: string[] = []
  const PAGE = 1000
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('market_days').select('trading_day').eq('symbol', 'MNQ')
      .order('trading_day').range(from, from + PAGE - 1)
    if (error || !data) break
    out.push(...data.map(d => d.trading_day as string))
    if (data.length < PAGE) break
  }
  return out
}

const FIELDS = 'id, date, time, exit_time, symbol, side, entry_price, exit_price, stop_loss, take_profit, net_pnl, exit_qty, strategy, setup_tags'

export default async function ReplayPage({ searchParams }: { searchParams: Promise<{ day?: string; trade?: string; kind?: string; start?: string }> }) {
  await ownerPage()
  const params = await searchParams
  const supabase = await getServerSupabase()
  const user = await getUser()
  const { selection } = await getAccountContext(user!.id)

  const [{ data: live }, { data: tests }, days] = await Promise.all([
    // Paged via fetchAll — a bare .limit(5000) stops at PostgREST's 1,000-row cap.
    // 'id' is the unique tiebreaker paging needs.
    fetchAll((from, to) => supabase.from('trades').select(FIELDS).eq('user_id', user!.id).match(accountMatch(selection))
      .not('net_pnl', 'is', null).order('date', { ascending: false }).order('id').range(from, to), 5000),
    fetchAll((from, to) => supabase.from('backtest_trades').select(FIELDS).eq('user_id', user!.id).is('deleted_at', null)
      .order('date', { ascending: false }).order('id').range(from, to), 5000),
    loadAvailableDays(supabase),
  ])

  const trades: ReplayTrade[] = [
    ...(live ?? []).map(t => ({ ...t, kind: 'live' as const })),
    ...(tests ?? []).map(t => ({ ...t, kind: 'backtest' as const })),
  ]

  return (
    <>
      <Header title="Replay" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-6">
        <ReplayClient
          trades={trades}
          availableDays={days}
          initialDay={params.day && /^\d{4}-\d{2}-\d{2}$/.test(params.day) ? params.day : null}
          initialTradeId={params.trade ?? null}
          initialKind={params.kind === 'live' || params.kind === 'backtest' ? params.kind : null}
          initialStart={params.start ?? null}
        />
      </div>
    </>
  )
}
