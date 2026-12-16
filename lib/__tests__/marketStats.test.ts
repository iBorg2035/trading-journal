import { describe, it, expect } from 'vitest'
import { MNQ_STATS, closestCutoff, withinCI, perContract, clock, beforeOpen, byNextHour } from '../marketStats'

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

describe('formatting', () => {
  it('turns points into dollars per contract', () => {
    expect(perContract(113.1, 2)).toBe('$226')
    expect(perContract(1000, 2)).toBe('$2,000')
  })
  it('drops the leading zero of a time', () => {
    expect(clock('09:30')).toBe('9:30')
    expect(clock('16:00')).toBe('16:00')
  })
  it('knows which times are before the 9:30 open', () => {
    expect(beforeOpen('08:00')).toBe(true)
    expect(beforeOpen('09:30')).toBe(false)
    expect(beforeOpen('10:00')).toBe(false)
  })
})

// Guards a bad regenerate of lib/data/mnqOrbStats.json.
describe('MNQ stats data', () => {
  it('has both periods and every range hour', () => {
    expect(MNQ_STATS.periods.map(p => p.id)).toEqual(['12m', 'all'])
    for (const p of MNQ_STATS.periods) expect(p.ranges.map(r => r.id)).toEqual(['0400', '0500', '0600', '0700', '0900'])
  })
  it('the claim points at a range that exists', () => {
    for (const p of MNQ_STATS.periods) expect(p.ranges.some(r => r.id === MNQ_STATS.claim.rangeId)).toBe(true)
  })
  for (const p of MNQ_STATS.periods) {
    for (const r of p.ranges) {
      describe(`${p.label}, ${r.label}`, () => {
        it('counts add up to the days', () => {
          const c = r.orb.counts
          expect(c.highOnly + c.lowOnly + c.both + c.neither).toBe(r.days)
          expect(r.breakdown.rows.reduce((s, x) => s + x.days, 0)).toBe(r.days)
        })
        it('shares add up to 100%', () => {
          expect(r.orb.onlyOne + r.orb.both + r.orb.neither).toBeCloseTo(100, 0)
          for (const c of r.cutoffs) expect(c.onlyOne + c.both + c.neither).toBeCloseTo(100, 0)
        })
        it('ends at 16:00 and includes the end of the next hour', () => {
          const last = r.cutoffs[r.cutoffs.length - 1]
          expect(last.time).toBe('16:00')
          expect(last.onlyOne).toBe(r.orb.onlyOne)
          expect(byNextHour(r)).toBeDefined()
        })
        it('can only break more sides with more time', () => {
          for (let i = 1; i < r.cutoffs.length; i++) {
            expect(r.cutoffs[i].time > r.cutoffs[i - 1].time).toBe(true)
            expect(r.cutoffs[i].atLeastOne).toBeGreaterThanOrEqual(r.cutoffs[i - 1].atLeastOne)
            expect(r.cutoffs[i].both).toBeGreaterThanOrEqual(r.cutoffs[i - 1].both)
          }
        })
        it('reach shrinks as the distance grows', () => {
          const x = r.extension.reach.map(q => q.pct)
          expect([...x].sort((a, b) => b - a)).toEqual(x)
        })
      })
    }
  }
})
