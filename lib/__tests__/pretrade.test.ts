import { describe, it, expect } from 'vitest'
import { computePretradeStats, isRecorded, pretradeToSave } from '@/lib/pretrade'
import type { PretradeCheck } from '@/lib/types'

const list = (...ticks: boolean[]): PretradeCheck[] =>
  ticks.map((checked, i) => ({ id: `c${i}`, name: `Check ${i + 1}`, checked }))

describe('isRecorded', () => {
  it('needs at least one ticked box', () => {
    expect(isRecorded(list(false, false))).toBe(false)
    expect(isRecorded(list(false, true))).toBe(true)
    expect(isRecorded(list(true, true))).toBe(true)
  })

  it('treats a missing, empty or malformed snapshot as not recorded', () => {
    expect(isRecorded(null)).toBe(false)
    expect(isRecorded(undefined)).toBe(false)
    expect(isRecorded([])).toBe(false)
    expect(isRecorded({} as unknown as PretradeCheck[])).toBe(false)
  })
})

describe('pretradeToSave', () => {
  it('saves nothing when no box is ticked', () => {
    expect(pretradeToSave(list(false, false, false))).toBeNull()
    expect(pretradeToSave([])).toBeNull()
  })

  it('saves the whole list, unticked items included, once one box is ticked', () => {
    const items = list(true, false, false)
    expect(pretradeToSave(items)).toEqual(items)
  })
})

describe('computePretradeStats', () => {
  it('skips untouched checklists, open trades and trades without one', () => {
    const stats = computePretradeStats([
      { pretrade: list(false, false), net_pnl: -100 },
      { pretrade: list(true, true), net_pnl: null },
      { pretrade: null, net_pnl: 50 },
    ])
    expect(stats.recorded).toBe(0)
    expect(stats.passedAll.trades).toBe(0)
    expect(stats.missedSome.trades).toBe(0)
    expect(stats.perCheck).toEqual([])
  })

  it('compares passed-all with missed-some and ranks the skipped checks', () => {
    const stats = computePretradeStats([
      { pretrade: list(true, true, true), net_pnl: 200 },
      { pretrade: list(true, true, true), net_pnl: -50 },
      { pretrade: list(true, false, true), net_pnl: -120 },
      { pretrade: list(true, false, false), net_pnl: -80 },
      { pretrade: list(false, false, false), net_pnl: -300 }, // untouched: ignored
    ])
    expect(stats.recorded).toBe(4)
    expect(stats.passedAll).toEqual({ trades: 2, wins: 1, winRate: 0.5, netPnl: 150, avgPnl: 75 })
    expect(stats.missedSome).toEqual({ trades: 2, wins: 0, winRate: 0, netPnl: -200, avgPnl: -100 })
    expect(stats.perCheck).toEqual([
      { name: 'Check 2', missed: 2, missedAvgPnl: -100 },
      { name: 'Check 3', missed: 1, missedAvgPnl: -80 },
    ])
  })
})
