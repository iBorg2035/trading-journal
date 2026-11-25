import { describe, it, expect } from 'vitest'
import { parseCoachRange, buildCoachInput, inTradingRange } from '@/lib/coachInput'

describe('parseCoachRange', () => {
  it('accepts a week and adds the week before', () => {
    expect(parseCoachRange({ from: '2026-11-16', to: '2026-11-22' })).toEqual({
      from: '2026-11-16', to: '2026-11-22', prevFrom: '2026-11-09', prevTo: '2026-11-15',
    })
  })

  it('skips the previous period for long ranges', () => {
    expect(parseCoachRange({ from: '2026-01-02', to: '2026-11-24' })).toMatchObject({ prevFrom: null, prevTo: null })
  })

  it('rejects anything that is not a valid range', () => {
    expect(parseCoachRange(null)).toBeNull()
    expect(parseCoachRange({ from: '2026-11-24', to: '2026-11-16' })).toBeNull()
    expect(parseCoachRange({ from: '2026-02-30', to: '2026-03-02' })).toBeNull()
    expect(parseCoachRange({ from: 'x', to: '2026-11-24' })).toBeNull()
    expect(parseCoachRange({ to: '2026-11-24' })).toBeNull()
  })
})

describe('buildCoachInput', () => {
  const t = (date: string, time: string, net_pnl: number, extra = {}) => ({
    date, time, exit_time: time, net_pnl, side: 'long', symbol: 'MNQ', account_id: 'acct-secret-123',
    notes: 'private note', fees: 1, gross_pnl: net_pnl + 1, mistakes: [] as string[], ...extra,
  })
  const week = [
    t('2026-11-16', '09:35:00', 200), t('2026-11-16', '10:00:00', -100), t('2026-11-17', '09:35:00', -50),
    t('2026-11-18', '09:35:00', 150, { side: 'short' }), t('2026-11-19', '09:35:00', -75, { mistakes: ['fomo'] }),
  ]
  const prev = [t('2026-11-10', '09:35:00', -300)]
  const range = parseCoachRange({ from: '2026-11-16', to: '2026-11-22' })!

  it('sends totals, patterns and findings', () => {
    const input = buildCoachInput(week, prev, range)
    expect(input.summary).toMatchObject({ trades: 5, wins: 2, netPnl: 125, tradingDays: 4 })
    expect(input.previousPeriod).toMatchObject({ from: '2026-11-09', to: '2026-11-15', trades: 1, netPnl: -300 })
    expect(input.sequence.afterALossSameDay).toBeDefined()
    expect(input.bySide.map(r => r.value).sort()).toEqual(['Long', 'Short'])
    expect(input.bySymbol).toBeUndefined() // one symbol: nothing to compare
    expect(input.taggedMistakes?.top[0]).toMatchObject({ mistake: 'FOMO entry', trades: 1, netPnl: -75 })
  })

  it('never includes account ids, notes or single trades', () => {
    const json = JSON.stringify(buildCoachInput(week, prev, range))
    expect(json).not.toContain('acct-secret-123')
    expect(json).not.toContain('private note')
    expect(json).not.toContain('09:35')
  })

  it('filters by trading day', () => {
    const sundayEvening = t('2026-11-15', '19:00:00', 10) // belongs to Monday the 16th
    expect(inTradingRange([sundayEvening, ...prev], '2026-11-16', '2026-11-22')).toEqual([sundayEvening])
  })
})
