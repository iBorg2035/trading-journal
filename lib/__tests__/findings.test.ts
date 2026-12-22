import { describe, it, expect } from 'vitest'
import {
  MNQ_FINDINGS, winPct, lift, knownMinutes, whenGroup, filterFindings, sortFindings,
} from '../findings'

const all = MNQ_FINDINGS.findings
const byId = (id: string) => all.find(f => f.id === id)!

describe('findings data', () => {
  it('has the 9 hits, numbered 1-9, each meeting the bar', () => {
    const hits = all.filter(f => f.status === 'hit')
    expect(hits.map(f => f.hit).sort((a, b) => a! - b!)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    for (const f of hits) {
      expect(f.recent.pct).toBeGreaterThanOrEqual(75)
      expect(f.all.pct).toBeGreaterThanOrEqual(75)
      expect(f.recent.n).toBeGreaterThanOrEqual(30)
      expect(f.all.z).toBeGreaterThanOrEqual(2.5)
      expect(f.use).toBeTruthy()
    }
  })

  it('gives every miss a reason and unique ids', () => {
    for (const f of all.filter(f => f.status === 'miss')) expect(f.reason).toBeTruthy()
    expect(new Set(all.map(f => f.id)).size).toBe(all.length)
  })

  it('has the user\'s pick, under the bar and marked as such', () => {
    const picks = all.filter(f => f.status === 'pick')
    expect(picks.map(f => f.id)).toEqual(['open-above-pdh-close-above', 'gap-given-back'])
    expect(picks[0]).toMatchObject({ hit: 1, live: true, recent: { pct: 74.1 }, all: { pct: 70.5 } })
    expect(picks[1]).toMatchObject({ hit: 2, live: true, known: '10:30', recent: { pct: 55.6, n: 9 }, all: { pct: 65.2, n: 69 } })
  })

  it('marks every hit known by 11:00 ET, and the pick, as a live alert (all but quiet lunch)', () => {
    const live = all.filter(f => f.live)
    expect(live.every(f => f.status !== 'miss')).toBe(true)
    expect(live).toHaveLength(10)
    expect(all.find(f => f.id === 'quiet-lunch')!.live).toBe(false)
  })
})

describe('win rate and filters', () => {
  const qo = byId('quiet-overnight') // 83.3% last 12 months, 78.0% all history

  it('uses the weaker period by default', () => {
    expect(winPct(qo)).toBe(78.0)
    expect(winPct(qo, 'recent')).toBe(83.3)
    expect(winPct(qo, 'all')).toBe(78.0)
    expect(lift(qo, 'recent')).toBeCloseTo(83.3 - qo.recent.basePct, 6)
  })

  it('filters by minimum win rate on the chosen basis', () => {
    const at80 = filterFindings(all, { minPct: 80, basis: 'both', hitsOnly: true, when: 'any' })
    expect(at80.map(f => f.id)).not.toContain('quiet-overnight')
    const recent80 = filterFindings(all, { minPct: 80, basis: 'recent', hitsOnly: true, when: 'any' })
    expect(recent80.map(f => f.id)).toContain('quiet-overnight')
    expect(filterFindings(all, { minPct: 0, basis: 'both', hitsOnly: false, when: 'any' })).toHaveLength(all.length)
  })

  it('keeps picks when misses are hidden', () => {
    const shown = filterFindings(all, { minPct: 70, basis: 'both', hitsOnly: true, when: 'any' })
    expect(shown.map(f => f.id)).toContain('open-above-pdh-close-above')
    expect(shown.some(f => f.status === 'miss')).toBe(false)
    expect(sortFindings(shown, 'win').at(-1)!.status).toBe('pick')
  })

  it('can include misses with high win rates', () => {
    const withMisses = filterFindings(all, { minPct: 75, basis: 'both', hitsOnly: false, when: 'any' })
    expect(withMisses.some(f => f.status === 'miss')).toBe(true)
    expect(withMisses.every(f => winPct(f) >= 75)).toBe(true)
  })

  it('groups by when the setup is known', () => {
    expect(knownMinutes('Prior close')).toBe(-1)
    expect(knownMinutes('9:30–10:45')).toBe(570)
    expect(knownMinutes('10:30')).toBe(630)
    expect(whenGroup('Prior close')).toBe('before')
    expect(whenGroup('9:30')).toBe('before')
    expect(whenGroup('10:30')).toBe('morning')
    expect(whenGroup('13:00')).toBe('later')
    const morning = filterFindings(all, { minPct: 0, basis: 'both', hitsOnly: true, when: 'morning' })
    expect(morning.map(f => f.id).sort()).toEqual(['gap-given-back', 'quiet-first-hour', 'trend-from-open'])
  })

  it('sorts by win rate, edge or time of day', () => {
    const hits = all.filter(f => f.status === 'hit')
    const byWin = sortFindings(hits, 'win')
    for (let i = 1; i < byWin.length; i++) expect(winPct(byWin[i - 1])).toBeGreaterThanOrEqual(winPct(byWin[i]))
    const byLift = sortFindings(hits, 'lift')
    for (let i = 1; i < byLift.length; i++) expect(lift(byLift[i - 1])).toBeGreaterThanOrEqual(lift(byLift[i]))
    const byTime = sortFindings(hits, 'time')
    expect(byTime[0].known).toBe('Prior close')
    expect(byTime[byTime.length - 1].known).toBe('13:00')
    expect(sortFindings(hits, 'win')).not.toBe(hits) // a copy
  })
})
