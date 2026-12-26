import { describe, expect, it } from 'vitest'
import { addDays, etToUtc } from '@/supabase/functions/market-signals/signal'
import { addDay, historyOf, LOAD_DAYS, SHOW_DAYS, type DayBars, type History } from '../planHistory'
import { planBase, prevTradingDay, type Bar } from '../tradePlan'

// Made-up days that wander the way prices do, so both rules trade on some of them. Always the same ones.
let seed = 7
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const days: DayBars[] = []
for (let d = '2026-10-21'; days.length < 60;) { d = prevTradingDay(d); days.unshift({ day: d, bars: [] }) }
let price = 20000
for (const d of days) {
  const from = etToUtc(addDays(d.day, -1), 18, 0).getTime() / 1000, to = etToUtc(d.day, 16, 0).getTime() / 1000, open = etToUtc(d.day, 9, 30).getTime() / 1000
  const push = random() < 0.4 ? 3 * Math.sign(random() - 0.5) : 0 // some days start with a strong hour
  for (let t = from; t < to; t += 60) {
    const o = price, size = t < open ? 4 : 12
    price = Math.round((price + (random() - 0.5) * size + (t >= open && t < open + 3600 ? push : 0.02)) * 4) / 4
    d.bars.push([t, o, Math.max(o, price) + 1, Math.min(o, price) - 1, price, 1] as Bar)
  }
}
const saved = (h: History) => JSON.parse(JSON.stringify(h)) as History // as it comes back from the cache

describe('the trade plan’s past days', { timeout: 30_000 }, () => { // a lot of made-up prices: slow on a busy computer
  it('come out the same when days are added one by one to a saved copy', () => {
    const all = historyOf(days.slice(-LOAD_DAYS))
    expect(new Set(all.past.trades.map(t => t.rule))).toEqual(new Set(['big_move', 'high_dip'])) // there is something to compare
    expect(all.days).toHaveLength(LOAD_DAYS)
    for (const since of [1, 3, 14]) {
      const old = saved(historyOf(days.slice(0, -since).slice(-LOAD_DAYS)))
      expect(days.slice(-since).reduce(addDay, old)).toEqual(all)
    }
    expect(planBase('2026-10-21', all.days)).toMatchObject({ off: null })
  })
  it('keep a trade made on the first day of the list', () => {
    const upTo = (n: number) => historyOf(days.slice(0, n).slice(-LOAD_DAYS))
    const { day } = upTo(LOAD_DAYS - 1).past.trades.at(-1)!
    const end = days.findIndex(d => d.day === day) + SHOW_DAYS // where the list starts on that day
    const h = addDay(saved(upTo(end - 1)), days[end - 1])
    expect([h.past.from, h.past.trades.at(-1)!.day]).toEqual([day, day])
    expect(h).toEqual(upTo(end))
  })
  it('come out the same while there are only a few', () => {
    for (const n of [1, 20, 21, 30]) expect(days.slice(0, n).reduce(addDay, historyOf([]))).toEqual(historyOf(days.slice(0, n)))
  })
})
