import { describe, it, expect } from 'vitest'
import { labelsOf, setupResults, otherTagRows, windowTable, SETUP_CONCEPTS, TIME_CONCEPTS, OUTSIDE_LABEL, type IctTrade } from '../ict'

const t = (over: Partial<IctTrade>): IctTrade => ({ date: '2026-12-01', time: '09:45:00', net_pnl: 100, setup_tags: null, ...over })
const concept = (id: string) => setupResults([]).find(r => r.concept.id === id)!.concept

describe('labelsOf', () => {
  it('splits tags and adds strategy, playbook and edges', () => {
    expect(labelsOf(t({ setup_tags: ' 15 min fvg , ,liquidity sweep', strategy: '10am reversal', playbook: ' ', edges: ['ORB'] })))
      .toEqual(['15 min fvg', 'liquidity sweep', '10am reversal', 'ORB'])
  })
})

describe('setup concept matching', () => {
  const m = (id: string, s: string) => concept(id).match.test(s)
  it('recognises the trader’s real tags', () => {
    expect(m('fvg', '15 min fvg')).toBe(true)
    expect(m('fvg', '4 hour / 15 min fvg + liquidity sweep')).toBe(true)
    expect(m('sweep', 'buy side liquidity sweep')).toBe(true)
    expect(m('sweep', '4 hour / 15 min fvg + liquidity sweep')).toBe(true)
  })
  it('matches whole words, not fragments', () => {
    expect(m('order_block', 'oblivious')).toBe(false)
    expect(m('order_block', 'OB retest')).toBe(true)
    expect(m('ote', 'remote')).toBe(false)
    expect(m('smt', 'smth')).toBe(false)
    expect(m('mss', 'mss')).toBe(true)
  })
  it('leaves non-ICT tags alone', () => {
    for (const c of SETUP_CONCEPTS) expect(c.match.test('10am reversal')).toBe(false)
  })
})

describe('setupResults', () => {
  it('counts a trade once per concept and skips open trades', () => {
    const res = setupResults([
      t({ setup_tags: 'fvg, 15 min FVG', net_pnl: 200 }),
      t({ setup_tags: 'fvg', net_pnl: -50 }),
      t({ setup_tags: 'fvg', net_pnl: null }),
      t({ setup_tags: 'liquidity sweep', net_pnl: 30 }),
    ])
    const fvg = res.find(r => r.concept.id === 'fvg')!
    expect(fvg.stats).toEqual({ count: 2, wins: 1, winRate: 50, netPnl: 150, avgPnl: 75 })
    expect(fvg.matched).toEqual(['fvg', '15 min FVG'])
    expect(res.find(r => r.concept.id === 'sweep')!.stats.count).toBe(1)
    expect(res.find(r => r.concept.id === 'smt')!.stats.count).toBe(0)
  })
})

describe('otherTagRows', () => {
  it('lists unrecognised tags once per trade, best first', () => {
    const rows = otherTagRows([
      t({ setup_tags: '10am reversal', strategy: '10AM Reversal', net_pnl: -40 }),
      t({ setup_tags: 'ORB, fvg', net_pnl: 90 }),
    ])
    expect(rows.map(r => [r.label, r.count, r.netPnl])).toEqual([['ORB', 1, 90], ['10am reversal', 1, -40]])
  })
})

describe('windowTable', () => {
  const kz = TIME_CONCEPTS.find(c => c.id === 'killzones')!.windows
  it('buckets by entry time, wraps midnight, keeps [start, end) apart', () => {
    const { rows, untimed } = windowTable([
      t({ time: '21:15:00', net_pnl: 10 }),  // Asia (wraps midnight)
      t({ time: '23:59:00', net_pnl: 5 }),   // Asia
      t({ time: '02:00:00', net_pnl: -20 }), // London open
      t({ time: '10:00:00', net_pnl: 50 }),  // London close, not NY AM
      t({ time: '09:59:00', net_pnl: 25 }),  // NY AM
      t({ time: '12:30:00', net_pnl: -5 }),  // outside
      t({ time: null, net_pnl: 99 }),        // untimed
      t({ time: '08:00:00', net_pnl: null }), // open trade
    ], kz)
    const by = Object.fromEntries(rows.map(r => [r.label, [r.count, r.netPnl]]))
    expect(by['Asia (8 PM–12 AM)']).toEqual([2, 15])
    expect(by['London open (2–5 AM)']).toEqual([1, -20])
    expect(by['New York AM (7–10 AM)']).toEqual([1, 25])
    expect(by['London close (10 AM–12 PM)']).toEqual([1, 50])
    expect(by['New York PM (1:30–4 PM)']).toEqual([0, 0])
    expect(by[OUTSIDE_LABEL]).toEqual([1, -5])
    expect(untimed).toBe(1)
    expect(rows.map(r => r.label).at(-1)).toBe(OUTSIDE_LABEL)
  })
})
