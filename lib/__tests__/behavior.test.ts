import { describe, it, expect } from 'vitest'
import { computeBehavior, suggestMistakes, REENTRY_MINUTES } from '@/lib/behavior'

const t = (date: string, time: string | null, exit_time: string | null, net_pnl: number | null, account_id: string | null = 'a') =>
  ({ date, time, exit_time, net_pnl, account_id })

const row = (rows: { key: string; count: number; netPnl: number }[], key: string) => rows.find(r => r.key === key)

describe('computeBehavior', () => {
  it('buckets each trade by the streak before it, reset every trading day', () => {
    const s = computeBehavior([
      t('2026-11-24', '09:30:00', '09:35:00', -100), // first
      t('2026-11-24', '10:00:00', '10:05:00', -50),  // after 1 loss
      t('2026-11-24', '11:00:00', '11:05:00', 80),   // after 2 losses
      t('2026-11-24', '12:00:00', '12:05:00', 20),   // after 1 win
      t('2026-11-24', '13:00:00', '13:05:00', 0),    // after 2 wins
      t('2026-11-24', '14:00:00', '14:05:00', 10),   // after BE
      t('2026-11-25', '09:30:00', '09:40:00', 30),   // new day: first again
    ])
    expect(row(s.afterOutcome, 'first')).toMatchObject({ count: 2, netPnl: -70 })
    expect(row(s.afterOutcome, 'l1')).toMatchObject({ count: 1, netPnl: -50 })
    expect(row(s.afterOutcome, 'l2')).toMatchObject({ count: 1, netPnl: 80 })
    expect(row(s.afterOutcome, 'w1')).toMatchObject({ count: 1, netPnl: 20 })
    expect(row(s.afterOutcome, 'w2')).toMatchObject({ count: 1, netPnl: 0 })
    expect(row(s.afterOutcome, 'be')).toMatchObject({ count: 1, netPnl: 10 })
    expect(s.afterLoss).toMatchObject({ count: 2, netPnl: 30 })
    expect(s.afterLossStreak).toMatchObject({ count: 1, netPnl: 80 })
    expect(s.baseline).toMatchObject({ count: 7, netPnl: -10 })
    // Rows with no trades are left out, in a fixed order.
    expect(s.afterOutcome.map(r => r.key)).toEqual(['first', 'w1', 'w2', 'be', 'l1', 'l2'])
  })

  it('treats the 18:00 ET open as the start of the next trading day', () => {
    const s = computeBehavior([
      t('2026-11-24', '15:00:00', '15:05:00', -100),
      t('2026-11-24', '18:05:00', '18:10:00', 40), // Wednesday's session: first trade, not "after a loss"
    ])
    expect(s.afterLoss.count).toBe(0)
    expect(row(s.afterOutcome, 'first')?.count).toBe(2)
  })

  it(`flags re-entries within ${REENTRY_MINUTES} minutes of a losing exit`, () => {
    const s = computeBehavior([
      t('2026-11-24', '09:30:00', '09:40:00', -100),
      t('2026-11-24', '09:45:00', '09:50:00', -20),  // 5 min after the loss closed: re-entry
      t('2026-11-24', '10:30:00', '10:35:00', 60),   // 40 min later: after a loss, not a re-entry
      t('2026-11-24', '10:36:00', null, -10),        // after a WIN: never a re-entry
    ])
    expect(s.reentry).toMatchObject({ count: 1, netPnl: -20 })
    expect(s.afterLoss.count).toBe(2)
  })

  it('measures from entry when the losing trade has no exit time (never over-flags)', () => {
    const s = computeBehavior([
      t('2026-11-24', '09:30:00', null, -100),
      t('2026-11-24', '09:38:00', null, 10), // 8 min after the loss OPENED: surely within 10 of it closing
      t('2026-11-24', '09:39:00', null, -5),
      t('2026-11-24', '10:30:00', null, 5),  // 51 min: unknown, not flagged
    ])
    expect(s.reentry.count).toBe(1)
    expect(s.reentry.netPnl).toBe(10)
  })

  it('does not count a trade opened while the losing one was still running', () => {
    const s = computeBehavior([
      t('2026-11-24', '09:30:00', '10:00:00', -100),
      t('2026-11-24', '09:45:00', '09:50:00', 30),
    ])
    expect(s.afterLoss.count).toBe(1)
    expect(s.reentry.count).toBe(0)
  })

  it('keeps accounts separate, so copied trades are not back-to-back re-entries', () => {
    const s = computeBehavior([
      t('2026-11-24', '09:30:00', '09:35:00', -100, 'a'),
      t('2026-11-24', '09:30:00', '09:35:00', -100, 'b'), // the copier's mirror on account b
      t('2026-11-24', '09:40:00', '09:45:00', 50, 'a'),
      t('2026-11-24', '09:40:00', '09:45:00', 50, 'b'),
    ])
    expect(row(s.afterOutcome, 'first')?.count).toBe(2)
    expect(s.afterLoss.count).toBe(2)
    expect(s.afterLossStreak.count).toBe(0)
    expect(s.reentry.count).toBe(2)
  })

  it('numbers trades within the day and sorts input that arrives out of order', () => {
    const day = Array.from({ length: 7 }, (_, i) => t('2026-11-24', `${String(9 + i).padStart(2, '0')}:00:00`, null, i + 1))
    const s = computeBehavior([...day].reverse())
    expect(s.byTradeNumber.map(r => [r.key, r.count, r.netPnl])).toEqual([
      ['1', 1, 1], ['2', 1, 2], ['3', 1, 3], ['4-5', 2, 9], ['6+', 2, 13],
    ])
    expect(s.lateTrades).toMatchObject({ count: 2, netPnl: 13 })
  })

  it('skips open trades and handles no trades', () => {
    const s = computeBehavior([t('2026-11-24', '09:30:00', null, null)])
    expect(s.baseline.count).toBe(0)
    expect(s.afterOutcome).toEqual([])
    expect(computeBehavior([]).reentry).toMatchObject({ count: 0, avgPnl: 0, winRate: 0 })
  })
})

describe('suggestMistakes', () => {
  const tr = (id: string, time: string, exit_time: string | null, net_pnl: number, account_id = 'a', date = '2026-11-16') =>
    ({ id, date, time, exit_time, net_pnl, account_id })

  it('flags revenge re-entries, tilt and overtrading from the trade order', () => {
    const s = suggestMistakes([
      tr('1', '09:30:00', '09:35:00', -100),
      tr('2', '09:40:00', '09:45:00', -100), // 5 min after a loss → revenge
      tr('3', '10:30:00', '10:35:00', 50),   // after 2 losses → tilt (not revenge: 45 min)
      tr('4', '11:00:00', '11:05:00', 50),
      tr('5', '11:10:00', '11:15:00', 50),
      tr('6', '11:20:00', '11:25:00', 50),   // 6th trade → overtrading
      tr('7', '09:31:00', '09:36:00', -100, 'b'), // other account: its own sequence
    ])
    expect(Object.fromEntries(s)).toEqual({ '2': ['revenge'], '3': ['tilt'], '6': ['overtrading'] })
  })

  it('starts fresh each trading day', () => {
    const s = suggestMistakes([
      tr('1', '16:50:00', '16:55:00', -100),
      tr('2', '18:01:00', '18:02:00', -100), // next trading day (18:00 rollover)
    ])
    expect(s.size).toBe(0)
  })
})
