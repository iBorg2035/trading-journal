import { describe, it, expect } from 'vitest'
import { computeMistakeStats, isReviewed, mistakeLabel } from '@/lib/mistakes'

describe('isReviewed', () => {
  it('counts the flag or any filled-in review field', () => {
    expect(isReviewed({})).toBe(false)
    expect(isReviewed({ reviewed: false, mistakes: [], followed_plan: null })).toBe(false)
    expect(isReviewed({ reviewed: true })).toBe(true)
    expect(isReviewed({ mistakes: ['fomo'] })).toBe(true)
    expect(isReviewed({ followed_plan: false })).toBe(true)
  })
})

describe('computeMistakeStats', () => {
  it('adds up each mistake, most expensive first, and splits clean from mistake trades', () => {
    const s = computeMistakeStats([
      { net_pnl: -100, mistakes: ['revenge', 'oversized'], followed_plan: false },
      { net_pnl: -50, mistakes: ['revenge'] },
      { net_pnl: 30, mistakes: ['fomo'], followed_plan: true },
      { net_pnl: 80, reviewed: true },                  // clean
      { net_pnl: 40, followed_plan: true },              // clean (answered the plan question)
      { net_pnl: -20, reviewed: true, followed_plan: false }, // broke plan, no tag: not clean
      { net_pnl: 500 },                                  // never reviewed
      { net_pnl: null, mistakes: ['tilt'] },             // open: ignored
    ])
    expect(s.total).toBe(7)
    expect(s.reviewed).toBe(6)
    expect(s.byMistake.map(r => [r.key, r.count, r.netPnl])).toEqual([
      ['revenge', 2, -150], ['oversized', 1, -100], ['fomo', 1, 30],
    ])
    expect(s.byMistake[0].label).toBe('Revenge trade')
    expect(s.withMistakes).toMatchObject({ count: 3, netPnl: -120 })
    expect(s.clean).toMatchObject({ count: 2, netPnl: 120, avgPnl: 60 })
    expect(s.followed).toMatchObject({ count: 2, netPnl: 70 })
    expect(s.broke).toMatchObject({ count: 2, netPnl: -120 })
  })

  it('counts a repeated tag once per trade and works before the columns exist', () => {
    expect(computeMistakeStats([{ net_pnl: -10, mistakes: ['tilt', 'tilt'] }]).byMistake[0].count).toBe(1)
    const s = computeMistakeStats([{ net_pnl: 10 }, { net_pnl: -5 }])
    expect(s).toMatchObject({ total: 2, reviewed: 0, byMistake: [] })
  })

  it('labels unknown keys readably', () => {
    expect(mistakeLabel('fomo')).toBe('FOMO entry')
    expect(mistakeLabel('some_old_tag')).toBe('some old tag')
  })
})
