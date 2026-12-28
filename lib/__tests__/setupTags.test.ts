import { describe, expect, it } from 'vitest'
import { SETUP_CONCEPTS } from '@/lib/ict'
import { needsSetup, rowsOf, SETUPS } from '@/lib/setupTags'
import { splitTags } from '@/lib/tradeFilters'

const matchesSetup = (tag: string) => SETUP_CONCEPTS.filter(c => c.match.test(tag)).map(c => c.id)
const trade = (over: Record<string, unknown> = {}) => ({
  id: 'a', date: '2030-01-10', time: '10:00:00', net_pnl: 10 as number | null, setup_tags: null as string | null, account_id: 'live' as string | null, ...over,
})

describe('needsSetup', () => {
  const ask = (...t: ReturnType<typeof trade>[]) => needsSetup(t, ['live'], '2030-01-20').map(x => x.id)
  it('asks about recent closed trades without a setup, newest first', () => {
    expect(ask(trade({ id: 'old' }), trade({ id: 'new', date: '2030-01-18' }), trade({ id: 'later', time: '10:30:00' }))).toEqual(['new', 'later', 'old'])
  })
  it('leaves out tagged and open trades, accounts no longer in use, and anything over two weeks old', () => {
    expect(ask(trade({ setup_tags: 'FVG' }), trade({ net_pnl: null }), trade({ account_id: 'failed' }), trade({ account_id: null }), trade({ date: '2030-01-05' }))).toEqual([])
    expect(ask(trade({ setup_tags: ' ' }))).toEqual(['a'])
  })
  it('counts days as trading days: 6 PM starts the next one', () => {
    expect(ask(trade({ id: 'before', date: '2030-01-05', time: '17:59:00' }), trade({ id: 'after', date: '2030-01-05', time: '18:00:00' }))).toEqual(['after'])
  })
})

describe('setup names', () => {
  it('are one tag each, so a trade lands in one row of the setup table', () => {
    for (const s of SETUPS) expect(splitTags(s)).toEqual([s])
  })
  it('are understood by the ICT page', () => {
    expect(matchesSetup('FVG')).toEqual(['fvg'])
    expect(matchesSetup('Sweep + FVG')).toEqual(['fvg', 'sweep'])
    for (const s of ['ORB break', 'PDH/PDL break', 'No setup', 'Not sure']) expect(matchesSetup(s)).toEqual([])
  })
})

it('tags every saved row behind a trade: split fills and copies on other accounts', () => {
  expect(rowsOf(trade({ fill_ids: ['b'], copy_ids: ['c', 'd', 'b'] }))).toEqual(['a', 'b', 'c', 'd'])
})
