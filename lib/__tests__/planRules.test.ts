import { describe, it, expect } from 'vitest'
import {
  checkRules, summarizeBreaks, parsePlanRules, limitsFor, describeRules, hasPlanRules, isMissingPlanRuleColumns,
  parseRuleFilter, matchesRuleFilter, inEntryWindow, maxLossOn, type PlanRules,
} from '@/lib/planRules'
import { collapseCopies } from '@/lib/copies'

type T = { id: string; date: string; time: string; exit_time: string; net_pnl: number; account_id: string; entry_qty?: number; exit_qty?: number; session?: string | null }
const tr = (id: string, time: string, exit_time: string, net_pnl: number, extra: Partial<T> = {}): T =>
  ({ id, date: '2026-12-01', time, exit_time, net_pnl, account_id: 'A', entry_qty: 1, exit_qty: 1, ...extra })
const rules = (r: Partial<PlanRules>): PlanRules => ({ blocked_sessions: [], max_trades_per_day: null, max_losses_in_row: null, rules_from: null, max_loss_per_trade: null, reentry_minutes: null, entry_start: null, entry_end: null, skip_start: null, skip_end: null, flat_by: null, ...r })
const noLimits = limitsFor([{ id: 'A', daily_loss_limit: null, max_contracts: null }])
const keys = (m: Map<T, { key: string }[]>, t: T) => (m.get(t) ?? []).map(b => b.key)

describe('maxLossOn', () => {
  it("is the plan's max loss from the day the rules start", () => {
    const r = rules({ max_loss_per_trade: 185, rules_from: '2026-12-02' })
    expect(['2026-12-01', '2026-12-02', '2026-12-28'].map(d => maxLossOn(r, d))).toEqual([null, 185, 185])
    expect(maxLossOn(rules({ max_loss_per_trade: 185 }), '2020-01-02')).toBe(185) // no start day: always
  })

  it('is null without a plan or without that rule', () => {
    expect(maxLossOn(null, '2026-12-28')).toBeNull()
    expect(maxLossOn(rules({}), '2026-12-28')).toBeNull()
  })
})

describe('checkRules', () => {
  it('flags sessions you do not trade, from rules_from on', () => {
    const before = tr('1', '19:00:00', '19:10:00', -100, { date: '2026-11-24' }) // Asia, before the rule
    const asia = tr('2', '20:00:00', '20:10:00', -50, { date: '2026-11-30' })    // Asia → trading day Dec 1
    const ny = tr('3', '09:40:00', '09:50:00', 80)
    const m = checkRules([before, asia, ny], rules({ blocked_sessions: ['asia'], rules_from: '2026-11-26' }), noLimits)
    expect(keys(m, before)).toEqual([])
    expect(m.get(asia)).toEqual([{ key: 'session', detail: 'Asia session' }])
    expect(keys(m, ny)).toEqual([])
  })

  it('flags trades past the daily max, per account', () => {
    const a = [1, 2, 3].map(i => tr(`a${i}`, `09:4${i}:00`, `09:4${i}:30`, 10))
    const b = [1, 2].map(i => tr(`b${i}`, `09:4${i}:05`, `09:4${i}:40`, 10, { account_id: 'B' }))
    const m = checkRules([...a, ...b], rules({ max_trades_per_day: 2 }), {})
    expect([...m.keys()].map(t => t.id)).toEqual(['a3'])
    expect(m.get(a[2])![0].detail).toBe('Trade #3 of the day (max 2)')
  })

  it('flags trades taken after N losses in a row, resetting each day', () => {
    const l1 = tr('1', '09:31:00', '09:35:00', -50)
    const l2 = tr('2', '09:40:00', '09:45:00', -50)
    const after = tr('3', '09:50:00', '09:55:00', 30)
    const nextDay = tr('4', '09:31:00', '09:35:00', 30, { date: '2026-12-02' })
    const m = checkRules([l1, l2, after, nextDay], rules({ max_losses_in_row: 2 }), {})
    expect(keys(m, after)).toEqual(['losses_in_row'])
    expect(m.get(after)![0].detail).toBe('After 2 losses in a row (stop at 2)')
    expect(keys(m, nextDay)).toEqual([])
  })

  it('flags trades opened once the day was past the daily loss limit (realized P&L only)', () => {
    const limits = limitsFor([{ id: 'A', daily_loss_limit: 600, max_contracts: null }, { id: 'B', daily_loss_limit: null, max_contracts: null }])
    const big = tr('1', '09:31:00', '09:50:00', -700)
    const overlapping = tr('2', '09:40:00', '09:45:00', -20) // opened while the big loss was still open
    const after = tr('3', '10:00:00', '10:05:00', 100)
    const otherAccount = tr('4', '10:01:00', '10:02:00', -5, { account_id: 'B' })
    const m = checkRules([big, overlapping, after, otherAccount], null, limits)
    expect(keys(m, big)).toEqual([])
    expect(keys(m, overlapping)).toEqual([])
    expect(m.get(after)).toEqual([{ key: 'daily_loss', detail: 'Day already at −$720, past your −$600 limit' }])
    expect(keys(m, otherAccount)).toEqual([])
  })

  it('flags more contracts than the account allows', () => {
    const limits = limitsFor([{ id: 'A', daily_loss_limit: null, max_contracts: 2 }])
    const ok = tr('1', '09:31:00', '09:35:00', 10, { entry_qty: 2, exit_qty: 2 })
    const scaled = tr('2', '09:40:00', '09:45:00', 10, { entry_qty: 3, exit_qty: 1 })
    const m = checkRules([ok, scaled], null, limits)
    expect(m.get(scaled)).toEqual([{ key: 'contracts', detail: '3 contracts (max 2)' }])
    expect(m.has(ok)).toBe(false)
  })

  it('counts copy-traded fills as one trader in the copies-once view', () => {
    const fill = (id: string, account_id: string, time: string, pnl: number) =>
      ({ ...tr(id, time, time, pnl, { account_id }), symbol: 'MNQ', side: 'long', entry_price: 21000 })
    // Trade 1 filled first on A, trade 2 first on B: per account each is "trade #1".
    const kept = collapseCopies([
      fill('a1', 'A', '09:31:00', -10), fill('b1', 'B', '09:31:01', -10),
      fill('b2', 'B', '09:45:00', -10), fill('a2', 'A', '09:45:02', -10),
    ])
    const m = checkRules(kept, rules({ max_trades_per_day: 1 }), {})
    expect([...m.keys()].map(t => t.id)).toEqual(['b2'])
  })
})

describe('summarizeBreaks', () => {
  it('totals the trades that broke a rule, costliest rule first', () => {
    const limits = limitsFor([{ id: 'A', daily_loss_limit: 100, max_contracts: 1 }])
    const t1 = tr('1', '20:00:00', '20:05:00', -150, { date: '2026-11-30' })                     // Asia
    const t2 = tr('2', '09:40:00', '09:45:00', -40, { entry_qty: 2, exit_qty: 2 })                // contracts + past limit
    const t3 = tr('3', '09:50:00', '09:55:00', 25)                                                // past limit
    const evening = tr('4', '19:00:00', '19:05:00', 60)                                           // Dec 1, 7 PM: Dec 2's Asia session
    const all = [t1, t2, t3, evening]
    const m = checkRules(all, rules({ blocked_sessions: ['asia'] }), limits)
    const s = summarizeBreaks([t1, t2, t3], m)
    expect(s).toEqual({
      checked: 3, trades: 3, netPnl: -165,
      byRule: [
        { key: 'session', label: "In a session you don't trade", trades: 1, netPnl: -150 },
        { key: 'contracts', label: 'Over your max contracts', trades: 1, netPnl: -40 },
        { key: 'daily_loss', label: 'After your daily loss limit', trades: 2, netPnl: -15 },
      ],
    })
    expect(keys(m, evening)).toEqual(['session'])
  })
})

describe('checkRules: max loss, wait after a loss, entry window', () => {
  it('flags losses over the max per trade', () => {
    const small = tr('1', '09:40:00', '09:45:00', -250)
    const big = tr('2', '10:40:00', '10:45:00', -251.5)
    const m = checkRules([small, big], rules({ max_loss_per_trade: 250 }), noLimits)
    expect(keys(m, small)).toEqual([])
    expect(m.get(big)).toEqual([{ key: 'max_loss', detail: 'Lost $252 (max $250)' }])
  })

  it('flags a trade opened too soon after a losing one closed', () => {
    const loss = tr('1', '09:40:00', '09:45:00', -100)
    const soon = tr('2', '09:48:00', '09:50:00', 50)     // 3 min after the loss
    const win = tr('3', '09:51:00', '09:55:00', 40)      // after a win: fine
    const loss2 = tr('4', '10:00:00', '10:05:00', -20)
    const later = tr('5', '10:15:00', '10:20:00', 10)    // 10 min after: fine
    const overlap = tr('6', '10:19:00', '10:30:00', 10)  // opened while #5 ran: not after a loss
    const m = checkRules([loss, soon, win, loss2, later, overlap], rules({ reentry_minutes: 10 }), noLimits)
    expect(m.get(soon)).toEqual([{ key: 'reentry', detail: 'Opened 3 min after a loss (wait 10)' }])
    expect([...m.keys()].map(t => t.id)).toEqual(['2'])
  })

  it('flags entries outside the window, wrapping past midnight', () => {
    const early = tr('1', '04:59:00', '05:10:00', 10)
    const inside = tr('2', '05:00:00', '05:10:00', 10)
    const late = tr('3', '11:00:00', '11:10:00', 10)
    const m = checkRules([early, inside, late], rules({ entry_start: '05:00', entry_end: '11:00' }), noLimits)
    expect(m.get(early)).toEqual([{ key: 'entry_window', detail: 'Opened 4:59 AM (window 5:00 AM–11:00 AM ET)' }])
    expect(keys(m, inside)).toEqual([])
    expect(keys(m, late)).toEqual(['entry_window'])
    expect(inEntryWindow('23:30', '18:00', '02:00')).toBe(true)
    expect(inEntryWindow('01:59', '18:00', '02:00')).toBe(true)
    expect(inEntryWindow('02:00', '18:00', '02:00')).toBe(false)
  })

  it('flags entries in the hours you skip', () => {
    const [before, first, last, after] = ['08:59:59', '09:00:00', '09:59:59', '10:00:00'].map((t, i) => tr(String(i), t, '10:30:00', 10))
    const m = checkRules([before, first, last, after], rules({ skip_start: '09:00', skip_end: '10:00' }), noLimits)
    expect([...m.keys()]).toEqual([first, last])
    expect(m.get(first)).toEqual([{ key: 'skip_hours', detail: 'Opened 9:00 AM (you skip 9:00 AM–10:00 AM ET)' }])
  })

  it('flags a trade still open past the flat-by time, when its exit time is known', () => {
    const list = [
      tr('in time', '10:00:00', '12:00:59', 10), tr('late', '10:00:00', '12:01:00', 10),
      tr('after it', '13:00:00', '13:30:00', 10), // opened later: the entry window's business
      tr('overnight', '21:30:00', '02:08:00', 10), tr('to the next afternoon', '21:30:00', '14:00:00', 10),
      { ...tr('no exit', '10:00:00', '', 10), exit_time: null as unknown as string },
    ]
    const m = checkRules(list, rules({ flat_by: '12:00' }), noLimits)
    expect([...m.keys()].map(t => t.id)).toEqual(['late', 'to the next afternoon'])
    expect(m.get(list[1])).toEqual([{ key: 'flat_by', detail: 'Closed 12:01 PM (flat by 12:00 PM ET)' }])
  })

  it('reads and describes the hours you skip and the flat-by time', () => {
    const r = parsePlanRules({ skip_start: '09:00:00', skip_end: '10:00:00', flat_by: '12:00:00' })
    expect(r).toMatchObject({ skip_start: '09:00', skip_end: '10:00', flat_by: '12:00' })
    expect(hasPlanRules(r)).toBe(true)
    expect(describeRules(r, {})).toEqual(['no entries 9:00 AM–10:00 AM ET', 'flat by 12:00 PM ET'])
    expect(parsePlanRules({ skip_start: '09:00', skip_end: null })).toMatchObject({ skip_start: null, skip_end: null })
    expect(isMissingPlanRuleColumns('column trading_plan.flat_by does not exist')).toBe(true)
  })

  it('parses the new settings and describes them', () => {
    const r = parsePlanRules({ max_loss_per_trade: '250.00', reentry_minutes: 10, entry_start: '05:00:00', entry_end: '11:00:00' })
    expect(r).toMatchObject({ max_loss_per_trade: 250, reentry_minutes: 10, entry_start: '05:00', entry_end: '11:00' })
    expect(hasPlanRules(r)).toBe(true)
    expect(parsePlanRules({ entry_start: '05:00:00', entry_end: null })).toMatchObject({ entry_start: null, entry_end: null })
    expect(describeRules(r, {})).toEqual(['max $250 loss a trade', 'wait 10 min after a loss', 'entries 5:00 AM–11:00 AM ET only'])
    expect(isMissingPlanRuleColumns('column trading_plan.max_loss_per_trade does not exist')).toBe(true)
  })
})

describe('plan rule settings', () => {
  it('cleans a trading_plan row', () => {
    expect(parsePlanRules({ blocked_sessions: ['asia', 'bogus', 'asia'], max_trades_per_day: 5, max_losses_in_row: 0, rules_from: '2026-11-26' }))
      .toEqual({ blocked_sessions: ['asia'], max_trades_per_day: 5, max_losses_in_row: null, rules_from: '2026-11-26', max_loss_per_trade: null, reentry_minutes: null, entry_start: null, entry_end: null, skip_start: null, skip_end: null, flat_by: null })
    expect(parsePlanRules(null)).toEqual({ blocked_sessions: [], max_trades_per_day: null, max_losses_in_row: null, rules_from: null, max_loss_per_trade: null, reentry_minutes: null, entry_start: null, entry_end: null, skip_start: null, skip_end: null, flat_by: null })
    expect(hasPlanRules(parsePlanRules({ max_trades_per_day: 3 }))).toBe(true)
    expect(hasPlanRules(parsePlanRules({}))).toBe(false)
  })

  it('describes what is checked', () => {
    const limits = limitsFor([{ id: 'A', daily_loss_limit: 600, max_contracts: null }])
    expect(describeRules(rules({ blocked_sessions: ['asia'], max_trades_per_day: 5 }), limits))
      .toEqual(['no Asia session trades', 'max 5 trades a day', 'daily loss limit'])
  })

  it('parses and applies the Trades "Rules" filter', () => {
    expect(['any', 'none', 'session', 'bogus', undefined, ''].map(parseRuleFilter)).toEqual(['any', 'none', 'session', '', '', ''])
    const found = [{ key: 'session' as const, detail: 'Asia session' }]
    expect(matchesRuleFilter(found, true, 'any')).toBe(true)
    expect(matchesRuleFilter(found, true, 'session')).toBe(true)
    expect(matchesRuleFilter(found, true, 'contracts')).toBe(false)
    expect(matchesRuleFilter(found, true, 'none')).toBe(false)
    expect(matchesRuleFilter(undefined, true, 'none')).toBe(true)
    expect(matchesRuleFilter(undefined, false, 'none')).toBe(false) // open trades aren't checked
    expect(matchesRuleFilter(undefined, false, '')).toBe(true)
  })

  it('recognizes the pre-migration error', () => {
    expect(isMissingPlanRuleColumns('column trading_plan.blocked_sessions does not exist')).toBe(true)
    expect(isMissingPlanRuleColumns('permission denied for table trading_plan')).toBe(false)
  })
})
