import { describe, it, expect } from 'vitest'
import { MNQ_STATS, closestCutoff, withinCI, perContract } from '../marketStats'

const cut = (time: string, onlyOne: number) => ({ time, onlyOne, both: 0, neither: 0, atLeastOne: 0 })

describe('closestCutoff', () => {
  it('picks the window whose share is nearest the quoted one', () => {
    const rows = [cut('10:30', 74.2), cut('11:00', 80.2), cut('11:30', 79.4), cut('16:00', 67.7)]
    expect(closestCutoff(rows, 81.6).time).toBe('11:00')
    expect(closestCutoff(rows, 66).time).toBe('16:00')
  })
})

describe('withinCI', () => {
  it('includes the ends', () => {
    expect(withinCI([61.9, 73.6], 73.6)).toBe(true)
    expect(withinCI([61.9, 73.6], 81.6)).toBe(false)
  })
})

describe('perContract', () => {
  it('turns points into dollars per contract', () => {
    expect(perContract(113.1, 2)).toBe('$226')
    expect(perContract(1000, 2)).toBe('$2,000')
  })
})

// Guards a bad regenerate of lib/data/mnqOrbStats.json.
describe('MNQ stats data', () => {
  it('has both periods', () => {
    expect(MNQ_STATS.periods.map(p => p.id)).toEqual(['12m', 'all'])
  })
  for (const p of MNQ_STATS.periods) {
    describe(p.label, () => {
      it('counts add up to the days', () => {
        const c = p.orb.counts
        expect(c.highOnly + c.lowOnly + c.both + c.neither).toBe(p.days)
        expect(p.breakdown.rows.reduce((s, r) => s + r.days, 0)).toBe(p.days)
      })
      it('shares add up to 100%', () => {
        expect(p.orb.onlyOne + p.orb.both + p.orb.neither).toBeCloseTo(100, 0)
        for (const c of p.cutoffs) expect(c.onlyOne + c.both + c.neither).toBeCloseTo(100, 0)
      })
      it('the 16:00 cutoff is the headline result', () => {
        const last = p.cutoffs[p.cutoffs.length - 1]
        expect(last.time).toBe('16:00')
        expect(last.onlyOne).toBe(p.orb.onlyOne)
      })
      it('can only break more sides with more time', () => {
        for (let i = 1; i < p.cutoffs.length; i++) {
          expect(p.cutoffs[i].atLeastOne).toBeGreaterThanOrEqual(p.cutoffs[i - 1].atLeastOne)
          expect(p.cutoffs[i].both).toBeGreaterThanOrEqual(p.cutoffs[i - 1].both)
        }
      })
      it('reach shrinks as the distance grows', () => {
        const r = p.extension.reach.map(x => x.pct)
        expect([...r].sort((a, b) => b - a)).toEqual(r)
      })
    })
  }
})
