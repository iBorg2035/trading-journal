import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { dipLevels, isTradingDay, moveLevels, nextTradingDay, pastTrades, planBase, planView, prevTradingDay, runRules, type Bar } from '../tradePlan'
import { dayDetail, inRollWindow } from '@/supabase/functions/market-signals/setups'
import { addDays, etToUtc } from '@/supabase/functions/market-signals/signal'
import { parseOpen, TradePlanCard, type PlanResponse } from '@/components/TradePlanPanel'

const DAY = '2026-10-21' // a Wednesday with 20+ ordinary days before it
const at = (h: number, m: number, day = DAY) => etToUtc(day, h, m).getTime() / 1000
const bar = (t: number, c: number, r = 0.5): Bar => [t, c, c + r, c - r, c, 1]
const span = (from: number, to: number, c: number, r?: number) => Array.from({ length: (to - from) / 60 }, (_, i) => bar(from + i * 60, c, r))
// An ordinary day: overnight and regular hours at 1000, regular-hours range exactly 100 (950-1050).
const ordinary = (day: string): Bar[] => [...span(at(18, 0, addDays(day, -1)), at(16, 0, day), 1000).filter(b => b[0] !== at(13, 0, day)), [at(13, 0, day), 1000, 1050, 950, 1000, 1]]
const days: string[] = []
for (let d = DAY; days.length < 24;) { d = prevTradingDay(d); days.push(d) }
const past = days.map(day => ({ day, bars: ordinary(day) }))
const hist = past.map(d => dayDetail(d.day, d.bars))
const base = planBase(DAY, hist)
const night = (high: number) => [...span(at(18, 0, addDays(DAY, -1)), at(9, 30), 1000), bar(at(5, 0), high - 0.5)].filter((b, i, a) => a.findLastIndex(x => x[0] === b[0]) === i)
const run = (bars: Bar[], final = true) => runRules(base, [...bars].sort((a, b) => a[0] - b[0]), final)

describe('the big move', () => {
  it('uses a 100-point normal day and yesterday’s high', () => {
    expect(base).toMatchObject({ normal: 100, prevHigh: 1050, off: null, dipOff: null })
    expect(moveLevels(1000.25, 101)).toEqual({ long: 1050.75, short: 949.75, stop: 1000.25 })
  })
  it('goes long at 10:30, holds to 4:00 and takes off costs', () => {
    const r = run([...night(1010), ...span(at(9, 30), at(10, 0), 1000), ...span(at(10, 0), at(12, 0), 1050), ...span(at(12, 0), at(16, 0), 1080)]).big_move
    expect(r).toMatchObject({ state: 'done', fill: { side: 1, entry: 1050, entryT: at(10, 30), stop: 1000, exit: 'time', price: 1080, points: 28.75 } })
  })
  it('goes short, and a gap through the stop fills at the open of that bar', () => {
    const r = run([...night(1010), ...span(at(9, 30), at(10, 0), 1000), ...span(at(10, 0), at(12, 0), 940), ...span(at(12, 0), at(16, 0), 1003)]).big_move
    expect(r).toMatchObject({ state: 'done', fill: { side: -1, entry: 940, exit: 'stop', price: 1003, points: -64.25 } })
  })
  it('does nothing under half a normal day, and waits until the 10:29 bar is in', () => {
    const b = [...night(1010), ...span(at(9, 30), at(10, 29), 1049.75)]
    b.find(x => x[0] === at(9, 30))![1] = 1000
    expect(run(b, false).big_move.state).toBe('waiting')
    expect(run([...b, bar(at(10, 29), 1049.75)], false).big_move.state).toBe('none')
  })
  it('shows a running trade before costs', () => {
    const r = run([...night(1010), ...span(at(9, 30), at(10, 0), 1000), ...span(at(10, 0), at(11, 0), 1050), ...span(at(11, 0), at(11, 5), 1060)], false).big_move
    expect(r).toMatchObject({ state: 'on', fill: { exit: null, price: 1060, points: 10 } })
  })
})

describe('the dip under yesterday’s high', () => {
  const open = span(at(9, 30), at(9, 40), 1040)
  it('buys 10 points down, stops 43.75 under and targets 68.75 over, whatever the day’s size', () => {
    expect(dipLevels(1040, 100)).toEqual({ entry: 1030, stop: 986.25, target: 1098.75 })
    expect(dipLevels(28000, 552)).toEqual({ entry: 27944.75, stop: 27901, target: 28013.5 })
    const r = run([...night(1060), ...open, ...span(at(9, 40), at(10, 0), 1029), ...span(at(10, 0), at(16, 0), 1140)]).high_dip
    expect(r).toMatchObject({ state: 'done', fill: { entry: 1029, entryT: at(9, 40), stop: 985.25, target: 1097.75, exit: 'target', points: 67.5 } })
  })
  it('needs one tick through the limit, and counts a stop first', () => {
    const touch = run([...night(1060), ...open, ...span(at(9, 40), at(16, 0), 1030.5)]).high_dip // low 1030.00
    expect(touch.state).toBe('none')
    const r = run([...night(1060), ...open, [at(9, 40), 1031, 1040, 1029, 1035, 1], [at(9, 41), 1031, 1100, 980, 1035, 1], ...span(at(9, 42), at(16, 0), 1035)]).high_dip
    expect(r).toMatchObject({ state: 'done', fill: { entry: 1030, exit: 'stop', price: 986.25, points: -45 } })
  })
  it('is cancelled when yesterday’s high trades first, and needs the overnight above it', () => {
    expect(run([...night(1060), ...open, ...span(at(9, 40), at(9, 50), 1052), ...span(at(9, 50), at(16, 0), 1020)]).high_dip).toMatchObject({ state: 'none', reason: expect.stringContaining('cancelled') })
    expect(run([...night(1049), ...open, ...span(at(9, 40), at(16, 0), 1020)]).high_dip).toMatchObject({ state: 'none', reason: expect.stringContaining('overnight') })
  })
  it('is working until 11:30, then off', () => {
    expect(run([...night(1060), ...open, ...span(at(9, 40), at(10, 30), 1040)], false).high_dip.state).toBe('armed')
    expect(run([...night(1060), ...open, ...span(at(9, 40), at(11, 30), 1040)], false).high_dip.state).toBe('none')
  })
})

describe('days the plan stays out', () => {
  it('knows trading days', () => {
    expect(isTradingDay('2026-12-25')).toBe(false)
    expect(nextTradingDay('2026-12-24')).toBe('2026-12-28')
    expect(prevTradingDay('2026-12-28')).toBe('2026-12-24')
  })
  it('skips early closes, days after a short session, and missing data', () => {
    expect(planBase('2026-11-27', hist).off).toMatch(/closes early/)
    const short = [{ ...hist[0], rthBars: 211 }, ...hist.slice(1)]
    expect(planBase(DAY, short).off).toMatch(/short one/)
    expect(planBase(DAY, hist.slice(1)).off).toMatch(/missing/)
    expect(planBase(DAY, hist.slice(0, 10)).off).toMatch(/fewer than 15/)
  })
  it('turns the dip off in contract roll weeks only', () => {
    for (const d of ['2021-06-11', '2024-09-16', '2024-12-17', '2026-03-23', '2026-12-14', '2026-12-21']) expect(inRollWindow(d)).toBe(true)
    for (const d of ['2026-12-10', '2026-12-22', '2026-10-16', '2027-03-11']) expect(inRollWindow(d)).toBe(false)
  })
})

describe('the card', () => {
  const show = (bars: Bar[], typed = '', extra: Partial<PlanResponse> = {}) => {
    const v = planView(DAY, true, bars, false, hist, pastTrades(past, 20))
    return renderToStaticMarkup(createElement(TradePlanCard, { view: { ...v, feedError: null, ...extra }, error: null, typed, onType: () => {} })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  }
  const early = [...night(1060).slice(0, -1), bar(at(9, 29), 1040)]
  it('gives distances before the open and prices once the open is typed', () => {
    const pre = show(early)
    expect(pre).toContain('50 points or more from the 9:30 open')
    expect(pre).toContain('10 points below the open')
    const typed = show(early, '1,040')
    expect(typed).toMatch(/Long if at or above 1,090\.00/)
    expect(typed).toMatch(/Buy limit, 9:31 to 11:30 1,030\.00/)
    expect(typed).toMatch(/Stop 986\.25 Target 1,098\.75/)
    expect(typed).toMatch(/Risk per contract \$88/)
    expect(pre).toContain('43.75 points below entry')
  })
  it('warns in red when a trade is over the reader’s limits', () => {
    expect(show(early, '1,040', { limits: { daily: 120, perTrade: null, contracts: 1 } })).toMatch(/Warning: Usually over your \$120 daily limit\. It fits only if the 10:30 price is 1,090\.00 to 1,100\.00 for a long/)
    expect(show(early, '', { limits: { daily: 120, perTrade: 45, contracts: 1 } }).match(/Warning:/g)).toHaveLength(2) // both trades
    expect(show(early, '1,040', { limits: { daily: 600, perTrade: null, contracts: 1 } })).not.toContain('Warning:')
    // The owner's size and limits: the dip fits, and every dollar figure is for two contracts.
    const two = show(early, '1,040', { limits: { daily: 600, perTrade: 185, contracts: 2 } })
    expect(two).toMatch(/Risk with your 2 contracts \$175 Back test with your 2 contracts, after costs: ?Last 12 months to Dec 14, 2026: \+\$134 a trade, won 70% of 33, worst losing stretch \$180\. ?2021 to Dec 2025: \+\$19 a trade, won 46% of 123, worst losing stretch \$1,620/)
    expect(two.match(/Warning:/g)).toHaveLength(1) // the big move only
    expect(two).not.toContain('per contract')
    const on = show([...night(1010), ...span(at(9, 30), at(10, 0), 1000), ...span(at(10, 0), at(11, 0), 1050)], '', { limits: { daily: 90, perTrade: null, contracts: 1 } })
    expect(on).toContain('Over your $90 daily limit: this risks $100 per contract.')
  })
  it('refuses a mistyped open and still works with no feed', () => {
    expect(show(early, '104')).toContain('more than 3% from the last price')
    expect(show([], '1040', { feedError: 'Yahoo 429' })).toMatch(/aren’t loading \(Yahoo 429\).*Long if at or above 1,090\.00/)
    expect(show(early, '1055')).toContain('it opened above yesterday’s high')
    expect(parseOpen('28,010.30')).toBe(28010.25)
    expect(parseOpen('abc')).toBeNull()
  })
})
