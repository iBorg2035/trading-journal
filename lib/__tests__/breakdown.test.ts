import { describe, it, expect } from 'vitest'
import { breakdownBy, normaliseKey, NONE_LABEL } from '@/lib/breakdown'

const t = (exit_reason: string | null, net_pnl: number | null) => ({ exit_reason, net_pnl })

describe('normaliseKey', () => {
  it('trims, collapses whitespace and lower-cases', () => {
    expect(normaliseKey('  Target   Hit ')).toBe('target hit')
    expect(normaliseKey(null)).toBe('')
    expect(normaliseKey('   ')).toBe('')
  })
})

describe('breakdownBy', () => {
  it('groups case/whitespace variants, buckets empties, sorts by net P&L', () => {
    const rows = breakdownBy([
      t('Target hit', 100), t('target  hit ', 50), t('TARGET HIT', -30),
      t('Stopped out', -80), t(null, 10), t('', -5), t('  ', 0),
    ], x => x.exit_reason)
    expect(rows).toEqual([
      { key: 'target hit', label: 'Target hit', count: 3, wins: 2, winRate: 66.7, netPnl: 120, avgPnl: 40 },
      { key: '', label: NONE_LABEL, count: 3, wins: 1, winRate: 33.3, netPnl: 5, avgPnl: 1.67 },
      { key: 'stopped out', label: 'Stopped out', count: 1, wins: 0, winRate: 0, netPnl: -80, avgPnl: -80 },
    ])
  })

  it('treats a null P&L as 0 and returns [] for no trades', () => {
    expect(breakdownBy([t('x', null)], x => x.exit_reason)[0]).toMatchObject({ count: 1, wins: 0, netPnl: 0 })
    expect(breakdownBy([], (x: { net_pnl: number | null }) => String(x.net_pnl))).toEqual([])
  })
})
