import { describe, it, expect } from 'vitest'
import { CHECKS, latestCheck, nearestOdds, orbView, rangeOf, stateAt, K_ALL, type Bar, type OrbTable } from '../orbLive'
import { etToUtc } from '@/supabase/functions/market-signals/signal'
import table from '../data/mnqOrbLive.json'

const DAY = '2026-12-23'
const at = (h: number, m: number, day = DAY) => etToUtc(day, h, m).getTime() / 1000
// One bar per minute from `from` to `to` (exclusive), each [t, c, c+1, c-1, c] around a path.
function bars(from: [number, number], to: [number, number], price: (i: number) => number): Bar[] {
  const out: Bar[] = []
  for (let t = at(...from), i = 0; t < at(...to); t += 60, i++) { const c = price(i); out.push([t, c, c + 1, c - 1, c, 10]) }
  return out
}
// Range 9:00-9:59 between 99 and 201 (closes 100..200), then whatever follows.
const range = bars([9, 0], [10, 0], i => (i % 2 ? 200 : 100))

describe('the 9-10am range state', () => {
  it('finds the range and nothing reached while price stays inside', () => {
    const b = [...range, ...bars([10, 0], [10, 30], () => 150)]
    expect(rangeOf(b, DAY)).toEqual({ high: 201, low: 99, bars: 60 })
    const st = stateAt(b, DAY, 10 * 60 + 30)!
    expect(st.state).toBe(0)
    expect(st.pos).toBeCloseTo(51 / 102)
    expect(st.nearHigh).toBeCloseTo(50 / 102) // highest high 151
    expect(st.nearLow).toBeCloseTo(50 / 102)
  })
  it('marks the low reached at or beyond it, and only counts bars before the check', () => {
    const b = [...range, ...bars([10, 0], [10, 10], () => 150), ...bars([10, 10], [10, 20], () => 100), ...bars([10, 20], [11, 0], () => 300)]
    const st = stateAt(b, DAY, 10 * 60 + 15)!
    expect(st.state).toBe(1) // low 99 touched by the 10:10 bar's low of 99
    expect(st.lowAt).toBe(at(10, 10))
    expect(st.highAt).toBeNull()
    expect(st.nearLow).toBe(0)
    expect(stateAt(b, DAY, 10 * 60 + 30)!.state).toBe(3)
  })
  it('picks the latest check whose last minute has arrived', () => {
    expect(latestCheck(at(10, 13), DAY)).toBeNull()
    expect(latestCheck(at(10, 14), DAY)).toBe(615)
    expect(latestCheck(at(10, 28), DAY)).toBe(615)
    expect(latestCheck(at(10, 29), DAY)).toBe(630)
    expect(latestCheck(at(11, 29), DAY)).toBe(690)
    expect(latestCheck(at(15, 59), DAY)).toBe(690) // the last check is 11:30
  })
})

describe('odds from the most similar days', () => {
  // Three past days at the 10:30 check, all with neither side reached.
  const t: OrbTable = {
    from: '2025-01-02', through: '2026-12-01', dayCount: 4, checks: CHECKS,
    days: ['2025-01-02', '2026-06-01', '2026-12-01', '2026-12-23'],
    rows: { '630': { s: [0, 0, 0, 0], pos: [50, 52, 90, 50], nh: [40, 45, 5, 40], nl: [40, 40, 80, 40], rh: [1, 0, 1, 1], rl: [0, 1, 0, 0] } },
  }
  const st = { state: 0, pos: 0.5, nearHigh: 0.4, nearLow: 0.4 } as Parameters<typeof nearestOdds>[3]
  it('uses only days before today, and splits out the last 12 months', () => {
    const o = nearestOdds(t, 630, 'high', st, DAY)!
    expect(o.n).toBe(3) // the 2026-12-23 row is today: never used
    expect(o.hits).toBe(2)
    expect(o.recentN).toBe(2) // 2025-01-02 is more than a year back
    expect(o.recentHits).toBe(1)
    expect(o.baseN).toBe(3)
  })
  it('gives nothing for a side already reached', () => {
    expect(nearestOdds(t, 630, 'high', { ...st, state: 2 }, DAY)).toBeNull()
    expect(nearestOdds(t, 630, 'low', { ...st, state: 1 }, DAY)).toBeNull()
    expect(nearestOdds(t, 630, 'low', { ...st, state: 3 }, DAY)).toBeNull()
  })
  it('takes the closest K_ALL days on the real table', () => {
    const real = table as OrbTable
    const o = nearestOdds(real, 690, 'high', { state: 1, pos: 0.1, nearHigh: 0.17, nearLow: 0 } as never, DAY)!
    expect(o.n).toBe(K_ALL)
    expect(o.pct).toBeGreaterThan(o.basePct) // a near miss on the high: better odds than an average low-first day
  })
})

describe('the panel view', () => {
  const t = table as OrbTable
  it('says nothing before 9:00 and shows the range forming until 10:00', () => {
    expect(orbView([], DAY, at(8, 30), t).phase).toBe('before')
    const v = orbView(range.slice(0, 20), DAY, at(9, 30), t)
    expect(v.phase).toBe('forming')
    expect(v.range?.bars).toBe(20)
  })
  it('waits for the 10:15 check, then gives odds for the sides not yet reached', () => {
    expect(orbView([...range, ...bars([10, 0], [10, 5], () => 150)], DAY, at(10, 15), t).phase).toBe('waiting')
    const v = orbView([...range, ...bars([10, 0], [10, 40], () => 150)], DAY, at(10, 50), t)
    expect(v.phase).toBe('live')
    expect(v.check).toBe(10 * 60 + 30)
    expect(v.odds.high?.n).toBe(K_ALL)
    expect(v.odds.low?.n).toBe(K_ALL)
  })
  it('keeps the 11:30 odds after the last check, and shows a side reached since as reached', () => {
    const v = orbView([...range, ...bars([10, 0], [12, 30], i => (i === 140 ? 250 : 150))], DAY, at(12, 40), t)
    expect(v.phase).toBe('live')
    expect(v.check).toBe(690)
    expect(v.state?.highAt).toBeNull() // as of 11:30
    expect(v.odds.high?.n).toBe(K_ALL)
    expect(v.latest?.highAt).toBe(at(12, 20)) // reached after the last check
  })
  it('sums up the day after the close', () => {
    const v = orbView([...range, ...bars([10, 0], [16, 0], i => (i === 100 ? 250 : 150))], DAY, at(16, 20), t)
    expect(v.phase).toBe('closed')
    expect(v.state?.highAt).toBe(at(11, 40))
    expect(v.close).toBe(150)
  })
  it('gives no odds on a short range (a holiday or a hole in the data)', () => {
    const v = orbView([...range.slice(0, 40), ...bars([10, 0], [10, 40], () => 150)], DAY, at(10, 50), t)
    expect(v.phase).toBe('no-data')
  })
})

describe('the exported table', () => {
  const t = table as OrbTable
  it('has every check, one value per day, and no prices', () => {
    expect(t.checks).toEqual(CHECKS)
    expect(t.days.length).toBe(t.dayCount)
    for (const c of t.checks) {
      const r = t.rows[String(c)]
      for (const k of ['s', 'pos', 'nh', 'nl', 'rh', 'rl'] as const) expect(r[k].length).toBe(t.dayCount)
      expect(Math.max(...r.s)).toBeLessThanOrEqual(3)
      expect(Math.max(...r.rh, ...r.rl)).toBeLessThanOrEqual(1)
      expect(Math.max(...r.nh, ...r.nl)).toBeLessThan(5000) // range widths x100, not prices
    }
  })
})
