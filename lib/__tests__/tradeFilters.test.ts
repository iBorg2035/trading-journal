import { describe, it, expect } from 'vitest'
import { splitTags, distinctValues, matchesExtraFilters, sortRows, type ExtraFilters } from '@/lib/tradeFilters'

const none: ExtraFilters = { strategy: '', tag: '', session: '', search: '' }
const trade = (o: Partial<{ strategy: string | null; setup_tags: string | null; session: string | null; notes: string | null; symbol: string }>) =>
  ({ strategy: null, setup_tags: null, session: null, notes: null, symbol: 'MNQ', ...o })

describe('splitTags / distinctValues', () => {
  it('splits comma tags and trims', () => {
    expect(splitTags(' vwap-reclaim,  with-trend ,,A+ ')).toEqual(['vwap-reclaim', 'with-trend', 'A+'])
    expect(splitTags(null)).toEqual([])
  })
  it('merges case/whitespace variants, first spelling wins, sorted', () => {
    expect(distinctValues(['ORB', ' orb ', 'VWAP  reclaim', null, '', 'vwap reclaim', 'Fade'])).toEqual(['Fade', 'ORB', 'VWAP reclaim'])
  })
})

describe('matchesExtraFilters', () => {
  it('passes everything with no filters', () => {
    expect(matchesExtraFilters(trade({}), none)).toBe(true)
  })
  it('strategy matches case-insensitively', () => {
    expect(matchesExtraFilters(trade({ strategy: 'orb ' }), { ...none, strategy: 'ORB' })).toBe(true)
    expect(matchesExtraFilters(trade({ strategy: 'Fade' }), { ...none, strategy: 'ORB' })).toBe(false)
    expect(matchesExtraFilters(trade({}), { ...none, strategy: 'ORB' })).toBe(false)
  })
  it('tag must be one of the trade tags (not a substring)', () => {
    expect(matchesExtraFilters(trade({ setup_tags: 'A+, with-trend' }), { ...none, tag: 'a+' })).toBe(true)
    expect(matchesExtraFilters(trade({ setup_tags: 'with-trend-2' }), { ...none, tag: 'with-trend' })).toBe(false)
  })
  it('session is exact', () => {
    expect(matchesExtraFilters(trade({ session: 'ny_am' }), { ...none, session: 'ny_am' })).toBe(true)
    expect(matchesExtraFilters(trade({ session: 'ny_pm' }), { ...none, session: 'ny_am' })).toBe(false)
  })
  it('search covers notes, symbol, strategy and tags, case-insensitively', () => {
    expect(matchesExtraFilters(trade({ notes: 'Chased the BREAKOUT' }), { ...none, search: 'breakout' })).toBe(true)
    expect(matchesExtraFilters(trade({ symbol: 'MES' }), { ...none, search: 'mes' })).toBe(true)
    expect(matchesExtraFilters(trade({ strategy: 'ORB' }), { ...none, search: 'orb' })).toBe(true)
    expect(matchesExtraFilters(trade({ setup_tags: 'vwap-reclaim' }), { ...none, search: 'VWAP' })).toBe(true)
    expect(matchesExtraFilters(trade({ notes: 'nothing here' }), { ...none, search: 'breakout' })).toBe(false)
  })
  it('filters combine with AND', () => {
    const t = trade({ strategy: 'ORB', session: 'ny_am', notes: 'clean' })
    expect(matchesExtraFilters(t, { ...none, strategy: 'ORB', session: 'ny_am', search: 'clean' })).toBe(true)
    expect(matchesExtraFilters(t, { ...none, strategy: 'ORB', session: 'ny_pm' })).toBe(false)
  })
})

describe('sortRows', () => {
  const rows = [{ id: 'a', v: 3 }, { id: 'b', v: null }, { id: 'c', v: -1 }, { id: 'd', v: 3 }, { id: 'e', v: 10 }]
  const ids = (r: { id: string }[]) => r.map(x => x.id).join('')
  it('sorts numbers both ways with nulls last and stable ties', () => {
    expect(ids(sortRows(rows, r => r.v, 'asc'))).toBe('cadeb')
    expect(ids(sortRows(rows, r => r.v, 'desc'))).toBe('eadcb')
  })
  it('sorts strings case-insensitively and numerically-aware; empty last', () => {
    const s = [{ id: 'a', v: 'mnq' }, { id: 'b', v: '' }, { id: 'c', v: 'ES' }, { id: 'd', v: 'item10' }, { id: 'e', v: 'item9' }]
    expect(ids(sortRows(s, r => r.v, 'asc'))).toBe('cedab')
    expect(ids(sortRows(s, r => r.v, 'desc'))).toBe('adecb')
  })
  it('does not mutate the input', () => {
    const copy = [...rows]
    sortRows(rows, r => r.v, 'asc')
    expect(rows).toEqual(copy)
  })
})
