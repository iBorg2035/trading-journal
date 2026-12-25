import { describe, it, expect } from 'vitest'
import { limitsFrom, moveRisk, overLimit, readLimits, riskLabel, usualSize } from '@/supabase/functions/market-signals/planRisk'
import { moveLevels } from '../tradePlan'

const DAY = '2026-12-29'
const acct = (daily_loss_limit: unknown, x: object = {}) => ({ status: 'active', daily_loss_limit, ...x })
const only = (daily: number | null, perTrade: number | null = null, contracts = 1) => ({ daily, perTrade, contracts })
const mnq = (...sizes: unknown[]) => sizes.map(entry_qty => ({ symbol: 'MNQ', entry_qty }))

describe('whose limits count', () => {
  it('takes the smallest limit on active accounts, as text or numbers', () => {
    expect(limitsFrom([acct('600'), acct(1000), acct(null), { status: 'failed', daily_loss_limit: 100 }], { max_loss_per_trade: '185.00', rules_from: '2026-12-02' }, mnq('2', '2', '1'), DAY)).toEqual(only(600, 185, 2))
    expect(limitsFrom([acct(null), acct(0)], null, [], DAY)).toEqual(only(null))
  })
  it('uses a scheduled change from its day, and a plan rule from its start', () => {
    const a = [acct(600, { pending_changes: { daily_loss_limit: 400 }, pending_effective_date: DAY })]
    expect(limitsFrom(a, { max_loss_per_trade: 185, rules_from: '2026-12-30' }, [], DAY)).toEqual(only(400))
    expect(limitsFrom(a, null, [], '2026-12-28')).toEqual(only(600))
    expect(limitsFrom([acct(600, { pending_changes: { max_contracts: 1 }, pending_effective_date: DAY })], null, [], DAY)).toEqual(only(600))
  })
  it('uses the most common recent MNQ size', () => {
    expect(usualSize(mnq('2', '2', '6', '1', '2'))).toBe(2)
    expect(usualSize(mnq('1', '2'))).toBe(2) // a tie: the bigger risk
    expect(usualSize([...mnq('2'), { symbol: 'ES', entry_qty: 5 }, { symbol: 'ES', entry_qty: 5 }])).toBe(2)
    expect(usualSize([])).toBe(1)
  })
  it('says so when they can’t be read', async () => {
    const db = (error: unknown) => ({ from: () => { const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, maybeSingle: async () => ({ data: null, error: null }), then: (f: (v: unknown) => unknown) => Promise.resolve({ data: error ? null : [acct(600)], error }).then(f) }; return q } })
    expect(await readLimits(db(null), 'u', DAY)).toEqual(only(600))
    expect(await readLimits(db({ message: 'down' }), 'u', DAY)).toBe('unread')
    expect(await readLimits({ from: () => { throw new Error('x') } }, 'u', DAY)).toBe('unread')
    expect(moveRisk(552, 27768.25, 'unread')).toMatchObject({ warning: null, note: expect.stringContaining('couldn’t be read') })
    expect(moveRisk(552, 27768.25, only(null)).note).toContain('isn’t checked')
  })
})

describe('the big move against the limits', () => {
  it('gives the least and the typical risk', () => {
    expect(moveRisk(552, null, only(null)).risk).toBe('$552 at least, about $729 typically')
  })
  it('counts every contract, and says whether 1 would fit', () => {
    expect(riskLabel(only(600, 185, 2))).toBe('Risk with your 2 contracts')
    expect(moveRisk(552, 27768.25, only(600, 185, 2))).toMatchObject({ risk: '$1,104 at least, about $1,457 typically', warning: 'Over your own $185 max loss per trade: even the smallest version risks $1,104 with your 2 contracts. Even 1 contract ($552) is over it. It’s over your $600 daily limit too. By your limits, there’s no trade here today.' })
    expect(moveRisk(552, 27768.25, only(600, null, 2)).warning).toBe('Over your $600 daily limit: even the smallest version risks $1,104 with your 2 contracts. 1 contract ($552) fits. By your limits, there’s no trade here at 2 contracts today.')
    expect(overLimit(27713, 27575, only(600, 185, 2))).toBe('Over your own $185 max loss per trade: this risks $552 with your 2 contracts. Even 1 contract ($276) is over it.')
    expect(overLimit(20080, 20000, only(600, 185, 2))).toBe('Over your own $185 max loss per trade: this risks $320 with your 2 contracts. 1 contract ($160) fits.')
  })
  it('warns when it’s usually over, with the prices that still fit', () => {
    expect(moveRisk(552, 27768.25, only(600)).warning).toBe('Usually over your $600 daily limit. It fits only if the 10:30 price is 28,044.25 to 28,068.25 for a long, or 27,468.25 to 27,492.25 for a short. Losses already taken today leave less room.')
    expect(moveRisk(552, null, only(600)).warning).toContain('within 300 points of the 9:30 open')
  })
  it('says there’s no trade when even the smallest version is over', () => {
    expect(moveRisk(552, 27768.25, only(600, 185)).warning).toBe('Over your own $185 max loss per trade: even the smallest version risks $552 per contract. It’s usually over your $600 daily limit too. By your limits, there’s no trade here today.')
    expect(moveRisk(640, 27768.25, only(600)).warning).toMatch(/^Over your \$600 daily limit: even the smallest version risks \$640/)
  })
  it('only notes it when it usually fits', () => {
    expect(moveRisk(300, 20000, only(600))).toMatchObject({ warning: null, note: expect.stringMatching(/^Usually within your \$600 daily limit/) })
  })
  it('never calls a price that breaks the limit a fit, or the reverse', () => {
    let checked = 0
    for (let i = 0; i < 400; i++) {
      const open = 20000 + (i * 137 % 4000) / 4, normal = 200 + (i * 7919 % 60000) / 100, daily = 200 + (i * 31 % 900), n = 1 + i % 3
      const r = moveRisk(normal, open, only(daily, null, n)), l = moveLevels(open, normal), t = r.warning ?? r.note!
      const m = t.match(/is ([\d,.]+) to ([\d,.]+) for a long, or ([\d,.]+) to ([\d,.]+) for a short/)
      const [a, b, c, d] = m ? m.slice(1).map(x => Number(x.replace(/,/g, ''))) : [1, 0, 1, 0]
      for (let q = -2400; q <= 2400; q += 1) {
        const p = open + q / 4, setup = p >= l.long || p <= l.short, fits = setup && Math.abs(p - open) * 2 * n <= daily
        if (((p >= a && p <= b) || (p >= c && p <= d)) !== fits) throw new Error(`${open} ${normal} ${daily} ${p}`)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(1e6)
  })
})

describe('a trade with a known entry and stop', () => {
  it('warns only past a limit, and names both when both are broken', () => {
    expect(overLimit(27713, 27575, only(600))).toBeNull()
    expect(overLimit(27713, 27575, only(600, 185))).toBe('Over your own $185 max loss per trade: this risks $276 per contract.')
    expect(overLimit(28100, 27768.25, only(600, 185))).toBe('Over your own $185 max loss per trade: this risks $664 per contract. It’s over your $600 daily limit too.')
    expect(overLimit(300, 0, only(600))).toBeNull() // exactly at the limit
  })
})
