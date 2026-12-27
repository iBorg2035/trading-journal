import { getServerSupabase, getUser, getAccountContext, getRuleCheck, getMarketCalendar } from '@/lib/session'
import { newsOnly } from '@/lib/marketCalendar'
import { checkRules, summarizeBreaks, describeRules } from '@/lib/planRules'
import { accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import { statsTrades } from '@/lib/splitFills'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { serverCurrentTradingDate, shiftDateISO, tradingDate } from '@/lib/risk'
import { isISODate, mondayOf } from '@/lib/weekly'
import { REVIEW_MIGRATION } from '@/lib/mistakes'
import { goalsByPeriod } from '@/lib/goals'
import type { Trade, WeeklyReview } from '@/lib/types'
import WeeklyReviewClient, { type WeekTrade } from './WeeklyReviewClient'

export default async function WeeklyReviewPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const params = await searchParams
  const supabase = await getServerSupabase()
  const user = await getUser()
  const uid = user!.id
  const [{ selection }, ruleCheck, { calendar }] = await Promise.all([getAccountContext(uid), getRuleCheck(uid), getMarketCalendar()])

  // The trading week in progress (ET, 18:00 rollover — so on Sunday evening it's
  // already the new week). Any ?week= date snaps to its Monday; future weeks clamp.
  const currentWeek = mondayOf(serverCurrentTradingDate())
  const asked = isISODate(params.week) ? mondayOf(params.week) : currentWeek
  const week = asked > currentWeek ? currentWeek : asked
  const prevWeek = shiftDateISO(week, -7)
  const weekEnd = shiftDateISO(week, 6)

  // This week and last week, by trading day: from the evening before last week's
  // Monday (its Sunday-evening open) through this week's Sunday. Paged (fetchAll):
  // PostgREST caps each request at 1,000 rows; 'id' is the unique tiebreaker.
  const [{ data: raw }, { data: reviews, error: reviewsError }, { data: goalRows }] = await Promise.all([
    fetchAll((from, to) => supabase
      .from('trades')
      .select('*')
      .eq('user_id', uid).match(accountMatch(selection))
      .not('net_pnl', 'is', null)
      .gte('date', shiftDateISO(prevWeek, -1))
      .lte('date', weekEnd)
      .order('date', { ascending: true })
      .order('time', { ascending: true, nullsFirst: true })
      .order('created_at', { ascending: true })
      .order('id')
      .range(from, to), 20000),
    supabase
      .from('weekly_reviews')
      .select('*')
      .eq('user_id', uid)
      .order('week_start', { ascending: false })
      .limit(520),
    // The weekly goal for this account view (none until the goals migration runs —
    // the Dashboard explains that, so an error here just means "no goal").
    supabase
      .from('trading_goals')
      .select('period, profit_target, loss_limit')
      .eq('user_id', uid)
      .eq('scope', selection)
      .eq('period', 'week'),
  ])

  // Only the fields the page uses (select('*') keeps working before the Review
  // columns exist; they're just undefined then).
  const slim = (t: Trade): WeekTrade => ({
    date: t.date, time: t.time, exit_time: t.exit_time, net_pnl: t.net_pnl, account_id: t.account_id,
    mistakes: t.mistakes ?? null, followed_plan: t.followed_plan ?? null, reviewed: t.reviewed ?? false,
    // For the insight of the week and the share image.
    side: t.side, symbol: t.symbol, session: t.session, fees: t.fees, gross_pnl: t.gross_pnl,
    playbook: t.playbook, emotion: t.emotion, rating: t.rating ?? null,
    // Copies-once view: one trade-order sequence across accounts (lib/copies).
    ...('sequence_key' in t ? { sequence_key: (t as { sequence_key: string }).sequence_key } : {}),
  })
  const inRange = (t: Trade, from: string, to: string) => { const d = tradingDate(t.date, t.time); return d >= from && d <= to }
  // Split fills joined into positions; in the 'lead' view copy-traded fills on other
  // accounts counted once (lib/splitFills statsTrades).
  const trades = statsTrades((raw ?? []) as Trade[], selection)
  const thisWeek = trades.filter(t => inRange(t, week, weekEnd))
  // Rule checks need whole trading days, which every week here is made of.
  const rulesText = describeRules(ruleCheck.rules, ruleCheck.limits)
  const ruleBreaks = rulesText.length
    ? { summary: summarizeBreaks(thisWeek, checkRules(thisWeek, ruleCheck.rules, ruleCheck.limits)), rulesText }
    : null

  return (
    <>
      <Header title="Weekly Review" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        {reviewsError && (
          <div className="mb-4 px-4 py-3 rounded-lg text-sm" style={{ background: 'color-mix(in srgb, var(--red) 10%, transparent)', border: '1px solid var(--red)', color: 'var(--red)' }}>
            Could not load your weekly reviews: {reviewsError.message}. This usually means a database migration hasn&apos;t been run yet — check the Supabase SQL Editor for <code>{REVIEW_MIGRATION}</code>.
          </div>
        )}
        <WeeklyReviewClient
          key={week}
          userId={uid}
          week={week}
          currentWeek={currentWeek}
          thisWeek={thisWeek.map(slim)}
          lastWeek={trades.filter(t => inRange(t, prevWeek, shiftDateISO(week, -1))).map(slim)}
          reviews={(reviews ?? []) as WeeklyReview[]}
          loadError={!!reviewsError}
          weekGoal={goalsByPeriod(goalRows ?? []).week ?? null}
          today={serverCurrentTradingDate()}
          ruleBreaks={ruleBreaks}
          calendar={newsOnly(calendar)}
        />
      </div>
    </>
  )
}
