import { describe, it, expect } from 'vitest'
import { dayDetail } from '@/supabase/functions/market-signals/setups'
import { addDays, buildAlertsEmail, etToUtc, type Bar } from '@/supabase/functions/market-signals/signal'
import { inPlanWindow, planLead } from '@/supabase/functions/market-signals/planEmail'
import type { Limits } from '@/supabase/functions/market-signals/planRisk'
import { prevTradingDay } from '../tradePlan'

const DAY = '2026-10-21'
const at = (h: number, m: number, day = DAY) => etToUtc(day, h, m).getTime() / 1000
const span = (from: number, to: number, c: number): Bar[] => Array.from({ length: (to - from) / 60 }, (_, i) => [from + i * 60, c, c + 0.5, c - 0.5, c, 1])
const set = (bars: Bar[], b: Bar) => bars.map(x => (x[0] === b[0] ? b : x))
// Ordinary days: regular hours 950-1050, so a normal day is 100 points and yesterday's high 1050.
const ordinary = (day: string) => set(span(at(18, 0, addDays(day, -1)), at(16, 0, day), 1000), [at(13, 0, day), 1000, 1050, 950, 1000, 1])
const days: string[] = []
for (let d = DAY; days.length < 24;) { d = prevTradingDay(d); days.push(d) }
const hist = days.map(d => dayDetail(d, ordinary(d)))
const night = (high: number) => set(span(at(18, 0, addDays(DAY, -1)), at(9, 30), 1000), [at(5, 0), 1000, high, 999, 1000, 1])
const none: Limits = { daily: null, perTrade: null, contracts: 1 }
const lead = (bars: Bar[], h = 9, m = 45, limits: Limits = none) => planLead(DAY, hist, bars, etToUtc(DAY, h, m), limits)
const text = (bars: Bar[], limits: Limits = none) => { const p = lead(bars, 9, 45, limits); if (p.state !== 'ready') throw new Error(p.reason); return p.lead.text.join('\n') }

describe('the trade levels email', () => {
  it('gives the big move’s levels and an open dip order', () => {
    const t = text([...night(1060), ...span(at(9, 30), at(9, 35), 1040)])
    for (const s of ['9:30 open: 1,040.00', 'Long at 10:30 if at or above: 1,090.00', 'Short at 10:30 if at or below: 990.00', 'Stop (the 9:30 open): 1,040.00',
      'Risk per contract: $100 at least, about $132 typically', 'Buy limit, until 11:30: 1,030.00', 'Stop: 986.25', 'Target: 1,098.75', 'Cancel if it trades above: 1,050.00', 'Risk per contract: $88', 'It hadn’t by 9:34']) expect(t).toContain(s)
  })
  it('warns at the top of a trade that breaks the reader’s limits', () => {
    const bars = [...night(1060), ...span(at(9, 30), at(9, 35), 1040)]
    const t = text(bars, { daily: 120, perTrade: 45, contracts: 1 })
    expect(t).toContain('BIG MOVE BY 10:30\nWARNING: Over your own $45 max loss per trade: even the smallest version risks $100 per contract. It’s usually over your $120 daily limit too.')
    expect(t).toContain('DIP UNDER YESTERDAY’S HIGH\nWARNING: Over your own $45 max loss per trade: this risks $88 per contract.')
    expect(text(bars, { daily: 600, perTrade: null, contracts: 1 })).not.toContain('WARNING')
    const two = text(bars, { daily: 600, perTrade: null, contracts: 2 })
    expect(two).toContain('Risk with your 2 contracts: $200 at least, about $264 typically')
    expect(two).toContain('Risk with your 2 contracts: $175')
    expect(two).toContain('Back test with your 2 contracts, after costs:\nLast 12 months to Dec 14, 2026: +$134 a trade, won 70% of 33, worst losing stretch $180.\n2021 to Dec 2025: +$19 a trade, won 46% of 123, worst losing stretch $1,620.')
  })
  it('gives no dip levels once it has triggered, been cancelled or is off', () => {
    const o = span(at(9, 30), at(9, 32), 1040)
    const gone = text([...night(1060), ...o, ...span(at(9, 32), at(9, 35), 1029)])
    expect(gone).toContain('Too late: it already triggered at 9:32, at 1,029.00')
    expect(gone).not.toContain('Buy limit')
    expect(text([...night(1060), ...o, ...span(at(9, 32), at(9, 35), 1052)])).toContain('No trade: yesterday’s high traded before the dip')
    expect(text([...night(1040), ...o])).toContain('No trade: the overnight stayed below yesterday’s high')
  })
  it('waits for the 9:30 open, and gives up at 10:15', () => {
    expect(lead(night(1060)).state).toBe('waiting')
    expect(lead(night(1060), 10, 15).state).toBe('none')
    expect(lead([...night(1060), ...span(at(9, 36), at(9, 40), 1040)]).state).toBe('none') // open missing
  })
  it('sends nothing on days the plan is off', () => {
    expect(planLead('2026-11-27', hist, [], etToUtc('2026-11-27', 9, 45), none)).toMatchObject({ state: 'none', reason: expect.stringMatching(/closes early/) })
    expect(planLead(DAY, [{ ...hist[0], rthBars: 211 }, ...hist.slice(1)], [], etToUtc(DAY, 9, 45), none)).toMatchObject({ state: 'none', reason: expect.stringMatching(/short one/) })
  })
  it('is only sent from 9:41 until 10:30 ET, winter and summer', () => {
    for (const d of ['2026-12-29', '2026-07-14']) {
      expect([[9, 30], [9, 45], [10, 0], [10, 15], [10, 30], [10, 45]].map(([h, m]) => inPlanWindow(etToUtc(d, h, m)))).toEqual([false, true, true, true, false, false])
    }
  })
  it('goes above the signals in one email, or alone', () => {
    const p = lead([...night(1060), ...span(at(9, 30), at(9, 35), 1040)])
    if (p.state !== 'ready') throw new Error('not ready')
    const s = { headline: 'Quiet overnight', facts: ['A fact.'], advice: 'Some advice.' }
    const alone = buildAlertsEmail([], [], DAY, 'https://x.test', false, p.lead)
    expect(alone.subject).toBe('MNQ trade levels (Wed, Oct 21)')
    expect(alone.text).not.toContain('How to use it')
    const both = buildAlertsEmail([s], ['Quiet'], DAY, 'https://x.test', false, p.lead)
    expect(both.subject).toBe('MNQ trade levels and 1 signal: Quiet (Wed, Oct 21)')
    for (const body of [both.text, both.html]) expect(body.indexOf('1,090.00')).toBeLessThan(body.indexOf('Quiet overnight'))
    expect(both.html).toContain('<h3 style="font-size:15px;margin:0 0 8px">Quiet overnight</h3>')
  })
})
