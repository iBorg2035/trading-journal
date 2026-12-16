import { describe, it, expect } from 'vitest'
import {
  MNQ_FINDINGS, winPct, lift, knownMinutes, whenGroup, filterFindings, sortFindings,
} from '../findings'
import { signalStatus, type TodaySignal } from '../marketSignals'

const all = MNQ_FINDINGS.findings
const byId = (id: string) => all.find(f => f.id === id)!

describe('findings data', () => {
  it('has the 8 hits, numbered 1-8, each meeting the bar', () => {
    const hits = all.filter(f => f.status === 'hit')
    expect(hits.map(f => f.hit).sort((a, b) => a! - b!)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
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

  it('marks only the quiet overnight hit as the live alert', () => {
    expect(all.filter(f => f.live).map(f => f.id)).toEqual(['quiet-overnight'])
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

  it('can include misses with high win rates', () => {
    const withMisses = filterFindings(all, { minPct: 75, basis: 'both', hitsOnly: false, when: 'any' })
    expect(withMisses.some(f => f.status === 'miss')).toBe(true)
    expect(withMisses.every(f => winPct(f) >= 75)).toBe(true)
  })

  it('groups by when the setup is known', () => {
    expect(knownMinutes('Prior close')).toBe(-1)
    expect(knownMinutes('10:30')).toBe(630)
    expect(whenGroup('Prior close')).toBe('before')
    expect(whenGroup('9:30')).toBe('before')
    expect(whenGroup('10:30')).toBe('morning')
    expect(whenGroup('13:00')).toBe('later')
    const morning = filterFindings(all, { minPct: 0, basis: 'both', hitsOnly: true, when: 'morning' })
    expect(morning.map(f => f.id).sort()).toEqual(['quiet-first-hour', 'trend-from-open'])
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

describe('signalStatus', () => {
  const sig = (over: Partial<TodaySignal>): TodaySignal => ({
    trading_day: '2026-12-16', triggered: false, value: 613.25, baseline: 583.4, ratio: 1.0512, detail: null,
    checkedAt: '2026-12-16T14:40:04Z', ...over,
  } as TodaySignal)
  const at = (iso: string) => new Date(iso)

  it('reports a normal day with the time it was checked', () => {
    const s = signalStatus(sig({}), at('2026-12-16T16:00:00Z'))
    expect(s.tone).toBe('normal')
    expect(s.text).toContain('9:40 AM ET')
    expect(s.text).toContain('613 pts = 1.05×')
    expect(s.text).toContain('No banner or email today')
  })

  it('reports a quiet day', () => {
    const s = signalStatus(sig({ triggered: true, value: 300, ratio: 0.51 }), at('2026-12-16T16:00:00Z'))
    expect(s.tone).toBe('quiet')
    expect(s.text).toContain('0.51×')
  })

  it('waits before 9:40 and while the window is open', () => {
    expect(signalStatus(null, at('2026-12-16T14:00:00Z')).text).toContain('runs at about 9:40')
    expect(signalStatus(null, at('2026-12-16T15:00:00Z')).tone).toBe('waiting')
    expect(signalStatus(sig({ trading_day: '2026-12-15' }), at('2026-12-16T14:00:00Z')).tone).toBe('waiting')
  })

  it('says why there is no check later in the day or at weekends', () => {
    expect(signalStatus(null, at('2026-12-16T17:00:00Z')).text).toContain('No check recorded today')
    expect(signalStatus(null, at('2026-12-19T15:00:00Z')).text).toContain('weekends') // Saturday
  })
})

