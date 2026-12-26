// The trade plan's past days (app/api/market/trade-plan): each day's figures, and what the two
// rules did on the last 20 of them. A past day never changes once it's saved, so a copy made
// earlier only needs the days since then.

import { FULL_RTH_BARS } from '@/supabase/functions/market-signals/signal'
import { dayDetail } from '@/supabase/functions/market-signals/setups'
import { pastTrades, planBase, runRules, type Bar, type PlanDay, type PlanView } from './tradePlan'

export const SHOW_DAYS = 20 // how many past days the results list covers
export const LOAD_DAYS = SHOW_DAYS + 21

export interface DayBars { day: string; bars: Bar[] }
export interface History { days: PlanDay[]; past: PlanView['past'] } // oldest day first

export function historyOf(days: DayBars[]): History {
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day))
  return { days: sorted.map(d => dayDetail(d.day, d.bars)), past: pastTrades(sorted, SHOW_DAYS) }
}

// The same as historyOf with one more day, which must be later than all of them.
export function addDay(h: History, { day, bars }: DayBars): History {
  const detail = dayDetail(day, bars)
  const did = h.days.length >= 20 && detail.rthBars >= FULL_RTH_BARS ? runRules(planBase(day, h.days), bars, true) : null
  const trades = (['high_dip', 'big_move'] as const).flatMap(rule => {
    const s = did?.[rule]
    return s?.state === 'done' ? [{ day, rule, fill: s.fill }] : []
  })
  const days = [...h.days, detail].slice(-LOAD_DAYS)
  const from = days[Math.max(20, days.length - SHOW_DAYS)]?.day ?? null
  return { days, past: { from, trades: [...trades, ...h.past.trades].filter(t => from !== null && t.day >= from) } }
}
