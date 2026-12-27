import { describe, it, expect } from 'vitest'
import { STATIC_CALENDAR } from '@/lib/marketCalendar'
import { parseCoachRange, buildCoachInput, inTradingRange } from '@/lib/coachInput'
import { checkRules, summarizeBreaks, limitsFor } from '@/lib/planRules'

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
    const input = buildCoachInput(week, prev, range, { calendar: STATIC_CALENDAR })
    expect(input.summary).toMatchObject({ trades: 5, wins: 2, netPnl: 125, tradingDays: 4 })
    expect(input.previousPeriod).toMatchObject({ from: '2026-11-09', to: '2026-11-15', trades: 1, netPnl: -300 })
    expect(input.sequence.afterALossSameDay).toBeDefined()
    expect(input.bySide.map(r => r.value).sort()).toEqual(['Long', 'Short'])
    expect(input.bySymbol).toBeUndefined() // one symbol: nothing to compare
    expect(input.taggedMistakes?.top[0]).toMatchObject({ mistake: 'FOMO entry', trades: 1, netPnl: -75 })
  })

  it('never includes account ids, notes or single trades', () => {
    const json = JSON.stringify(buildCoachInput(week, prev, range, { calendar: STATIC_CALENDAR }))
    expect(json).not.toContain('acct-secret-123')
    expect(json).not.toContain('private note')
    expect(json).not.toContain('09:35')
  })

  it('includes rule breaks when rules are checked, still without account ids', () => {
    expect(buildCoachInput(week, prev, range, { calendar: STATIC_CALENDAR }).planRuleBreaks).toBeUndefined()
    const rules = { blocked_sessions: [], max_trades_per_day: 1, max_losses_in_row: null, rules_from: null, max_loss_per_trade: null, reentry_minutes: null, entry_start: null, entry_end: null, skip_start: null, skip_end: null, flat_by: null }
    const summary = summarizeBreaks(week, checkRules(week, rules, limitsFor([{ id: 'acct-secret-123', daily_loss_limit: null, max_contracts: null }])))
    const input = buildCoachInput(week, prev, range, { calendar: STATIC_CALENDAR, ruleBreaks: { checking: ['max 1 trades a day'], summary } })
    expect(input.planRuleBreaks).toEqual({
      rulesChecked: ['max 1 trades a day'], tradesChecked: 5, tradesThatBrokeARule: 1, netPnlOfThoseTrades: -100,
      byRule: [{ rule: 'Over your max trades a day', trades: 1, netPnl: -100 }],
    })
    expect(JSON.stringify(input)).not.toContain('acct-secret-123')
  })

  it('filters by trading day', () => {
    const sundayEvening = t('2026-11-15', '19:00:00', 10) // belongs to Monday the 16th
    expect(inTradingRange([sundayEvening, ...prev], '2026-11-16', '2026-11-22')).toEqual([sundayEvening])
  })
})
