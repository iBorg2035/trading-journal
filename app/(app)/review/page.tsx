import { Suspense, type ComponentProps } from 'react'
import { getServerSupabase, getUser, getAccountContext, getRuleCheck, getOwner, readForView } from '@/lib/session'
import { accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import { tradingDate, shiftDateISO } from '@/lib/risk'
import ReviewClient from './ReviewClient'
import { statsTrades } from '@/lib/splitFills'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { leakReport, leakTrend, type LeakOptions, type LeakTrade } from '@/lib/leaks'
import { checkStops, type StopCheckTrade } from '@/lib/stopCheck'
import MoneyLeaks from '@/components/MoneyLeaks'

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const params = await searchParams
  const supabase = await getServerSupabase()
  const user = await getUser()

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
  const [{ selection, data: [{ data: rawTrades }, { data: history }] }, { data: journal }, { accounts }, ruleCheck] = await Promise.all([
    readForView(user!.id, view => Promise.all([
      // Paged (fetchAll): PostgREST caps each request at 1,000 rows; 'id' is the
      // unique tiebreaker paging needs.
      fetchAll((rFrom, rTo) => supabase
        .from('trades')
        .select('*')
        .eq('user_id', user!.id).match(accountMatch(view))
        .not('net_pnl', 'is', null)
        .gte('date', shiftDateISO(from, -1))
        .lte('date', to)
        .order('date', { ascending: true })
        .order('time', { ascending: true, nullsFirst: true })
        .order('created_at', { ascending: true })
        .order('id')
        .range(rFrom, rTo), 20000),
      // Every closed trade (only what "Where the money went" needs), for this month's
      // leaks and the month-by-month trend. Newest first so the cap trims old history.
      fetchAll((rFrom, rTo) => supabase
        .from('trades')
        .select('id, date, time, exit_time, net_pnl, account_id, session, symbol, side, entry_price, exit_price, entry_qty, exit_qty, point_value, fees, created_at')
        .eq('user_id', user!.id).match(accountMatch(view))
        .not('net_pnl', 'is', null)
        .order('date', { ascending: false })
        .order('id')
        .range(rFrom, rTo), 20000),
    ])),
    supabase
      .from('journal_entries')
      .select('*')
      .eq('user_id', user!.id)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true }),
    getAccountContext(user!.id), getRuleCheck(user!.id),
  ])

  // Split fills joined into positions; in the 'lead' view copy-traded fills on other
  // accounts counted once (lib/splitFills statsTrades).
  const trades = statsTrades(rawTrades ?? [], selection)
    .map(t => ({ ...t, date: tradingDate(t.date, t.time) }))
    .filter(t => t.date >= from && t.date <= to)

  // Where the money went: on the ORIGINAL dates (the habits are worked out per
  // trading day from date + time, so they must not see the re-dated copies above).
  const leakTrades: MonthTrade[] = statsTrades(history ?? [], selection)
    .map(t => ({ ...t, net_pnl: Number(t.net_pnl) }))
  const leakOpts: LeakOptions = {
    limits: ruleCheck.limits,
    blockedSessions: ruleCheck.rules?.blocked_sessions ?? [],
    maxLossesInRow: ruleCheck.rules?.max_losses_in_row ?? null,
    maxRisk: ruleCheck.rules?.max_loss_per_trade,
    reentryMinutes: ruleCheck.rules?.reentry_minutes ?? undefined,
    entryWindow: ruleCheck.rules?.entry_start && ruleCheck.rules.entry_end
      ? { start: ruleCheck.rules.entry_start, end: ruleCheck.rules.entry_end } : null,
  }
  const prevMonth = (mon === 0 ? `${year - 1}-12` : `${yearStr}-${String(mon).padStart(2, '0')}`)
  const inMonth = (m: string) => leakTrades.filter(t => tradingDate(t.date, t.time).slice(0, 7) === m)
  const monthTrades = inMonth(monthParam)
  const prevTrades = inMonth(prevMonth)
  const copiesNote = selection === 'lead' ? 'copy-traded fills counted once'
    : selection === 'all' ? `all ${accounts.length} accounts; a copied trade counts on each account`
    : `${accounts.find(a => a.id === selection)?.name ?? 'this account'} only`
  const leakProps = {
    month: monthParam,
    prev: prevTrades.length ? leakReport(prevTrades, leakOpts) : null,
    trend: leakTrend(leakTrades, leakOpts),
    copiesNote,
  }

  return (
    <>
      <Header title="Monthly Review" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        <ReviewClient trades={trades} journal={journal ?? []} month={monthParam}>
          {/* The stop line waits for a price lookup, so the section shows without it first. */}
          <Suspense fallback={<MoneyLeaks {...leakProps} report={leakReport(monthTrades, leakOpts)} />}>
            <CheckedLeaks {...leakProps} trades={monthTrades} options={leakOpts} />
          </Suspense>
        </ReviewClient>
      </div>
    </>
  )
}

type MonthTrade = LeakTrade & StopCheckTrade

// "Where the money went" with its stop line checked against the saved prices (left out
// when that lookup isn't available, and for everyone but the owner, whose prices they are).
async function CheckedLeaks({ trades, options, ...rest }:
  Omit<ComponentProps<typeof MoneyLeaks>, 'report'> & { trades: MonthTrade[]; options: LeakOptions }) {
  const stops = options.maxRisk != null && await getOwner() ? await checkStops(await getServerSupabase(), trades, options.maxRisk) : null
  const checked = stops ? trades.map((t, i) => ({ ...t, stop: stops[i] })) : trades
  return <MoneyLeaks {...rest} report={leakReport(checked, options)} />
}
