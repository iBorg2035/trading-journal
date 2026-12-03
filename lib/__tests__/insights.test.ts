import { describe, it, expect } from 'vitest'
import { STATIC_CALENDAR } from '@/lib/marketCalendar'
import { computeInsights, topInsights, usd, signedUsd } from '@/lib/insights'

const cal = { calendar: STATIC_CALENDAR }

type T = Parameters<typeof computeInsights>[0][number]
const trade = (date: string, time: string, exit_time: string, net_pnl: number, extra: Partial<T> = {}): T =>
  ({ date, time, exit_time, net_pnl, side: 'long', symbol: 'MNQ', account_id: 'a', fees: 1, gross_pnl: net_pnl + 1, ...extra })

// Each day: a winning first trade, then a loss, then a quick re-entry that also loses.
function revengeWeek(): T[] {
  const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23']
  return days.flatMap(d => [
    trade(d, '09:35:00', '09:40:00', 150),
    trade(d, '10:00:00', '10:20:00', -80),
    trade(d, '10:22:00', '10:40:00', -120),
  ])
}

describe('computeInsights', () => {
  it('needs enough trades to say anything', () => {
    expect(computeInsights(revengeWeek().slice(0, 5), cal)).toEqual([])
  })

  it('finds the quick re-entry leak and prefers it over the general after-loss one', () => {
    const ins = computeInsights(revengeWeek(), cal)
    const ids = ins.map(i => i.id)
    expect(ids).toContain('reentry')
    expect(ids).not.toContain('after-loss')
    const re = ins.find(i => i.id === 'reentry')!
    expect(re.tone).toBe('bad')
    expect(re.impact).toBe(720)
    expect(re.title).toBe('Jumping back in within 10 min of a loss cost $720')
    // Ranked by money involved, biggest first.
    const badImpacts = ins.filter(i => i.tone === 'bad').map(i => i.impact)
    expect(badImpacts).toEqual([...badImpacts].sort((a, b) => b - a))
  })

  it('spots holding losers and never shows two insights about the same thing', () => {
    const ins = computeInsights(revengeWeek(), cal)
    const hold = ins.find(i => i.id === 'hold')!
    // Losers average 19 min (20 and 18), winners 5 min.
    expect(hold.title).toBe('You hold losers 3.8× longer than winners')
    expect(hold.impact).toBe(1200)
    const keys = ins.flatMap(i => i.keys)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('reports tagged mistakes and the best pattern', () => {
    const ts = revengeWeek().map(t => ((t.net_pnl ?? 0) < 0 ? { ...t, mistakes: ['fomo'] } : { ...t, mistakes: [] }))
    const ins = computeInsights(ts, cal)
    expect(ins.find(i => i.id === 'mistake:fomo')?.title).toBe('Trades tagged “FOMO entry” cost $1,200')
    const good = ins.filter(i => i.tone === 'good')
    expect(good.length).toBeGreaterThan(0)
    expect(good[0].title).toMatch(/^Your edge: .*\+\$/)
    const top = topInsights(ins, 2, 1)
    expect(top.filter(i => i.tone === 'bad')).toHaveLength(2)
    expect(top[top.length - 1].tone).toBe('good')
  })

  it('formats money without cents', () => {
    expect(usd(-1234.56)).toBe('$1,235')
    expect(signedUsd(-5853.4)).toBe('−$5,853')
    expect(signedUsd(12)).toBe('+$12')
    expect(signedUsd(0)).toBe('$0')
  })
})
