import { describe, it, expect } from 'vitest'
import { leakReport, leakTrend, type LeakTrade, type LeakOptions } from '@/lib/leaks'

const t = (date: string, time: string, net_pnl: number, account_id = 'a1'): LeakTrade =>
  ({ date, time, exit_time: null, net_pnl, account_id })

const opts: LeakOptions = {
  limits: { a1: { daily_loss_limit: 600, max_contracts: 2 } },
  blockedSessions: ['asia'],
  maxLossesInRow: 2,
  maxRisk: 250,
}

// One trading day on a1 (Dec 8):
//  19:00 Dec 7 (Asia, blocked)  +100
//  09:40  -400  (big loss: 150 past $250)
//  09:45  -300  re-entry 5 min after a loss; big loss (50 past)
//  10:30  -50   after 2 losses in a row; the day is already at -600 = past the $600 limit
//  11:00  +200  after 3 losses, past the limit (-650)
//  12:00  -100  6th trade; day back at -450, but a limit stop lasts the day
const day = [
  t('2026-12-07', '19:00:00', 100),
  t('2026-12-08', '09:40:00', -400),
  t('2026-12-08', '09:45:00', -300),
  t('2026-12-08', '10:30:00', -50),
  t('2026-12-08', '11:00:00', 200),
  t('2026-12-08', '12:00:00', -100),
]

describe('leakReport', () => {
  const r = leakReport(day, opts)
  const leak = (k: string) => r.leaks.find(l => l.key === k)

  it('summarizes the month', () => {
    expect([r.summary.count, r.summary.netPnl, r.summary.avgWin, r.summary.avgLoss]).toEqual([6, -550, 150, -212.5])
  })

  it('prices each leak', () => {
    expect([leak('reentry')?.count, leak('reentry')?.cost]).toEqual([1, 300])
    expect([leak('loss_streak')?.count, leak('loss_streak')?.netPnl]).toEqual([2, 150]) // the 10:30 trade came after 2 losses
    expect([leak('past_limit')?.count, leak('past_limit')?.netPnl]).toEqual([2, 150])
    expect([leak('late')?.count, leak('late')?.cost]).toEqual([1, 100])
    expect([leak('blocked')?.count, leak('blocked')?.cost]).toEqual([1, 0]) // made money: no cost
    expect([leak('big_loss')?.count, leak('big_loss')?.cost]).toEqual([2, 200])
    // biggest cost first
    expect(r.leaks[0].key).toBe('reentry')
  })

  it('counts days that ended past the daily limit', () => {
    expect(r.daysPastLimit).toEqual({ days: 0, ofDays: 1, net: 0 }) // ended at -550: inside the limit
    const worse = leakReport([...day, t('2026-12-08', '13:00:00', -200)], opts)
    expect(worse.daysPastLimit).toEqual({ days: 1, ofDays: 1, net: -750 })
  })

  it('works out what simple rules would have done', () => {
    const w = Object.fromEntries(r.whatIf.map(x => [x.key, [x.net, x.trades]]))
    expect(w.actual).toEqual([-550, 6])
    expect(w.no_reentry).toEqual([-250, 5])
    expect(w.stop_streak).toEqual([-600, 3])   // stops before the 10:30 trade
    expect(w.stop_limit).toEqual([-600, 3])    // stops at 10:30, when the day is at -600
    expect(w.no_blocked).toEqual([-650, 5])
    expect(w.all).toEqual([-400, 1])           // Asia +100 skipped, -400 kept, re-entry skipped, then stopped
    expect(w.cap).toBeUndefined()              // not without checking prices: see the stop tests below
  })

  it('splits by session and entry hour in trading-day order', () => {
    expect(r.bySession.map(s => [s.session, s.count, s.netPnl])).toEqual([['asia', 1, 100], ['ny_am', 4, -550], ['ny_lunch', 1, -100]])
    expect(r.byHour.map(h => h.hour)).toEqual([19, 9, 10, 11, 12])
  })

  it('leaves out leaks that never happened and works on no trades', () => {
    const clean = leakReport([t('2026-12-09', '10:00:00', 120)], { ...opts, blockedSessions: [] })
    expect(clean.leaks).toEqual([])
    expect(clean.whatIf.map(x => x.key)).toEqual(['actual', 'no_reentry', 'stop_streak', 'stop_limit', 'all'])
    expect(leakReport([], opts).summary.count).toBe(0)
  })
})

describe('leakReport with Trading Plan settings', () => {
  it('claims nothing about a plan that isn’t there', () => {
    const r = leakReport(day.map(x => ({ ...x, stop: { hit: true, exact: true } })), { ...opts, maxRisk: null, maxLossesInRow: null })
    expect(r.leaks.find(l => l.key === 'big_loss')).toBeUndefined()
    expect(r.whatIf.find(x => x.key === 'cap')).toBeUndefined()
    expect(r.leaks.find(l => l.key === 'loss_streak')).toMatchObject({ count: 2, note: 'Trading on after a losing streak' })
  })

  it('uses the plan max loss, wait after a loss and entry window', () => {
    const r = leakReport(day, { ...opts, maxRisk: 350, reentryMinutes: 5, entryWindow: { start: '05:00', end: '11:00' } })
    const leak = (k: string) => r.leaks.find(l => l.key === k)
    expect([leak('big_loss')?.count, leak('big_loss')?.cost]).toEqual([1, 50]) // only -400 is past $350
    expect(leak('reentry')).toBeUndefined()                                    // 5 min is not sooner than 5
    expect([leak('outside_window')?.count, leak('outside_window')?.netPnl]).toEqual([3, 200]) // 19:00, 11:00, 12:00
    const w = Object.fromEntries(r.whatIf.map(x => [x.key, [x.net, x.trades]]))
    expect(w.no_window).toEqual([-750, 3])
    expect(leakReport(day, { ...opts, reentryMinutes: 6 }).leaks.find(l => l.key === 'reentry')?.count).toBe(1)
  })
})

describe('a stop on every trade', () => {
  const ok = { hit: false, exact: true }
  const row = (trades: LeakTrade[]) => leakReport(trades, { ...opts, maxRisk: 185 }).whatIf.find(x => x.key === 'cap')

  it('counts the winners it would have closed, not only the losses it would have cut', () => {
    const r = row([
      { ...t('2026-12-08', '09:40:00', -400), stop: { hit: true, exact: true } }, // cut to -185
      { ...t('2026-12-08', '10:10:00', 300), stop: { hit: true, exact: true } },  // went past the stop first: -185
      { ...t('2026-12-08', '10:30:00', 250), stop: ok },
      { ...t('2026-12-08', '11:00:00', -100), stop: ok },
    ])
    // Only cutting the loss would have shown +265.
    expect(r).toMatchObject({ net: -220, trades: 4, atBest: false, label: 'A $185 stop on every trade' })
    expect(r?.note).toBe('Shortens 1 loss, but also closes 1 trade that went past the stop first and ended better.')
  })

  it('says so when it is only a best case', () => {
    const r = row([
      { ...t('2026-12-08', '09:40:00', -400), stop: { hit: true, exact: true } },
      { ...t('2026-12-08', '10:10:00', 300), stop: { hit: false, exact: false } }, // no exit time
      { ...t('2026-12-08', '10:30:00', 250), stop: null },                         // no prices
    ])
    expect(r).toMatchObject({ net: 365, atBest: true })
    expect(r?.note).toBe('Shortens 1 loss and closes no other trade early. Best case: 1 trade has no exit time saved, so it may have closed more. 1 trade couldn\'t be checked against prices.')
    // Without an exit time, a stop that was hit even in the best case was hit for sure.
    expect(row([{ ...t('2026-12-08', '10:10:00', 300), stop: { hit: true, exact: false } }])).toMatchObject({ net: -185, atBest: false })
  })

  it('is left out unless every trade went through the check', () => {
    expect(row([t('2026-12-08', '09:40:00', -400)])).toBeUndefined()
    expect(row([{ ...t('2026-12-08', '09:40:00', -400), stop: null }, t('2026-12-08', '10:10:00', 300)])).toBeUndefined()
    expect(row([])).toBeUndefined()
  })

  it('has nothing to say when no trade went that far', () => {
    expect(row([{ ...t('2026-12-08', '10:10:00', 300), stop: ok }])).toMatchObject({ net: 300, note: 'No trade went that far against you.' })
  })
})

describe('leakTrend', () => {
  it('gives one row per trading month, oldest first', () => {
    const rows = leakTrend([...day, t('2026-11-30', '18:30:00', -80), t('2026-11-03', '10:00:00', 50)], opts)
    // Nov 30 18:30 belongs to the Dec 1 trading day
    expect(rows.map(r => [r.month, r.trades, r.net])).toEqual([['2026-11', 1, 50], ['2026-12', 7, -630]])
    expect(rows[1].cost.reentry).toBe(300)
    expect(rows[0].cost.big_loss).toBe(0)
  })
})
