import { describe, it, expect } from 'vitest'
import { presetRanges, splitRanges, inRange, rangeStats, whatChanged } from '@/lib/compare'

const t = (date: string, time: string, net_pnl: number | null, extra: Record<string, unknown> = {}) =>
  ({ date, time, net_pnl, gross_pnl: net_pnl, fees: 1, side: 'long', symbol: 'MNQ', session: null, ...extra })

describe('ranges', () => {
  it('builds the presets from today', () => {
    expect(presetRanges('week', '2026-11-24')).toEqual({
      a: { from: '2026-11-23', to: '2026-11-24', label: 'This week (so far)' },
      b: { from: '2026-11-16', to: '2026-11-22', label: 'Last week' },
    })
    const m = presetRanges('month', '2026-03-10')
    expect(m.a).toEqual({ from: '2026-03-01', to: '2026-03-10', label: 'March 2026 (so far)' })
    expect(m.b).toEqual({ from: '2026-02-01', to: '2026-02-28', label: 'February 2026' })
    const d = presetRanges('30d', '2026-11-24')
    expect(d.a.from).toBe('2026-10-26')
    expect(d.b).toMatchObject({ from: '2026-09-26', to: '2026-10-25' })
    expect(splitRanges('2026-11-01', '2026-11-24')).toMatchObject({ a: { from: '2026-11-01', to: '2026-11-24' }, b: { from: '', to: '2026-10-31' } })
  })

  it('filters by trading day', () => {
    const ts = [t('2026-11-22', '19:00:00', 5), t('2026-11-22', '10:00:00', 7)] // Sun evening → Mon
    expect(inRange(ts, { from: '2026-11-23', to: '2026-11-23' }).map(x => x.net_pnl)).toEqual([5])
    expect(inRange(ts, { from: '', to: '2026-11-22' }).map(x => x.net_pnl)).toEqual([7])
  })
})

describe('rangeStats', () => {
  it('summarises trades, days and drawdown', () => {
    const s = rangeStats([
      t('2026-11-23', '09:31:00', 100),
      t('2026-11-23', '09:45:00', -300),
      t('2026-11-24', '09:31:00', 50),
      t('2026-11-24', '10:00:00', null), // open
    ])
    expect(s.trades).toBe(3)
    expect(s.wins).toBe(2)
    expect(s.winRate).toBe(66.7)
    expect(s.netPnl).toBe(-150)
    expect(s.profitFactor).toBe(0.5)
    expect(s.days).toBe(2)
    expect(s.greenDays).toBe(1)
    expect(s.redDays).toBe(1)
    expect(s.bestDay).toBe(50)
    expect(s.worstDay).toBe(-200)
    expect(s.maxDrawdown).toBe(-300)
    expect(s.dailyCurve.map(d => d.cum)).toEqual([-200, -150])
    expect(rangeStats([]).winRate).toBeNull()
  })
})

describe('whatChanged', () => {
  it('ranks the attributes that moved the most', () => {
    const a = [t('2026-11-23', '09:31:00', 400, { side: 'long' }), t('2026-11-23', '10:31:00', -50, { side: 'short' })]
    const b = [t('2026-11-16', '09:31:00', 100, { side: 'long' }), t('2026-11-16', '10:31:00', -500, { side: 'short' })]
    const rows = whatChanged(a, b)
    expect(rows[0]).toMatchObject({ label: 'Side: Short', a: -50, b: -500, delta: 450 })
    expect(rows.find(r => r.label === 'Side: Long')).toMatchObject({ delta: 300 })
    // One symbol only: no Symbol rows.
    expect(rows.some(r => r.label.startsWith('Symbol'))).toBe(false)
  })
})
