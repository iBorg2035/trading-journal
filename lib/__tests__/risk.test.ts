import { describe, it, expect } from 'vitest'
import {
  tradingDate, shiftDateISO, computeAccountStatus, computePositionSize, tradeRiskLimit,
  computeExecutionStats, computeCommissionDrag, DEFAULT_ACCOUNT,
  type RiskTrade, type ExecutionTrade,
} from '@/lib/risk'
import type { AccountSettings } from '@/lib/types'

// Trading days used below (2026): Mon 11-02, Tue 11-03, Wed 11-04.
const settings = (o: Partial<AccountSettings>): AccountSettings => ({ ...DEFAULT_ACCOUNT, ...o })
let seq = 0
const tr = (date: string, time: string | null, net_pnl: number | null, extra: Partial<RiskTrade> = {}): RiskTrade =>
  ({ date, time, created_at: `2026-01-01T00:00:${String(seq++ % 60).padStart(2, '0')}Z`, net_pnl, ...extra })
// A clock well after every test trade, so EOD mode treats all of them as closed days.
const LATER = new Date('2026-11-20T12:00:00')

describe('tradingDate', () => {
  it('keeps the calendar date before 18:00 ET', () => {
    expect(tradingDate('2026-11-02', '17:59:59')).toBe('2026-11-02')
    expect(tradingDate('2026-11-02', '09:30')).toBe('2026-11-02')
  })
  it('rolls to the next day from 18:00 ET (Globex open)', () => {
    expect(tradingDate('2026-11-01', '18:00')).toBe('2026-11-02') // Sunday evening -> Monday
    expect(tradingDate('2026-12-31', '23:15')).toBe('2027-01-01')
  })
  it('treats a missing time as already dated to its trading day', () => {
    expect(tradingDate('2026-11-01', null)).toBe('2026-11-01')
  })
})

describe('shiftDateISO', () => {
  it('shifts across month/year ends and leap days', () => {
    expect(shiftDateISO('2026-01-31', 1)).toBe('2026-02-01')
    expect(shiftDateISO('2027-01-01', -1)).toBe('2026-12-31')
    expect(shiftDateISO('2028-02-28', 1)).toBe('2028-02-29')
  })
  it('is unaffected by DST changes', () => {
    expect(shiftDateISO('2026-03-07', 1)).toBe('2026-03-08')
    expect(shiftDateISO('2026-03-08', 1)).toBe('2026-03-09')
    expect(shiftDateISO('2026-11-01', 1)).toBe('2026-11-02')
  })
})

describe('computeAccountStatus — intraday trailing', () => {
  const s = settings({ starting_balance: 50000, trailing_drawdown: 2000, trailing_locks_at_initial: true, trailing_lock_offset: 100, trailing_mode: 'intraday' })

  it('ratchets the floor with the high-water mark and locks at start + offset', () => {
    const r1 = computeAccountStatus([tr('2026-11-02', '10:00', 1000)], s, LATER)
    expect(r1.highWaterMark).toBe(51000)
    expect(r1.drawdownFloor).toBe(49000)
    expect(r1.trailingLocked).toBe(false)

    const r2 = computeAccountStatus([tr('2026-11-02', '10:00', 1000), tr('2026-11-02', '11:00', 1500)], s, LATER)
    expect(r2.highWaterMark).toBe(52500)
    expect(r2.drawdownFloor).toBe(50100) // raw 50500, capped at the lock level
    expect(r2.trailingLocked).toBe(true)
    expect(r2.cushion).toBe(2400)
  })

  it('a breach is permanent even after equity recovers', () => {
    const r = computeAccountStatus([tr('2026-11-02', '10:00', -2000), tr('2026-11-02', '11:00', 3000)], s, LATER)
    expect(r.balance).toBe(51000)
    expect(r.trailingBreached).toBe(true)
  })

  it('does not breach while equity stays above the floor', () => {
    const r = computeAccountStatus([tr('2026-11-02', '10:00', -1999)], s, LATER)
    expect(r.trailingBreached).toBe(false)
  })
})

describe('computeAccountStatus — EOD trailing', () => {
  const s = settings({ starting_balance: 50000, trailing_drawdown: 2000, trailing_locks_at_initial: false, trailing_mode: 'eod' })

  it('ratchets only on the day close, not on the intraday peak', () => {
    const trades = [tr('2026-11-02', '10:00', 1500), tr('2026-11-02', '11:00', -1400), tr('2026-11-03', '10:00', 0)]
    const eod = computeAccountStatus(trades, s, LATER)
    expect(eod.highWaterMark).toBe(50100) // day-1 close, not its 51500 peak
    const intraday = computeAccountStatus(trades, { ...s, trailing_mode: 'intraday' }, LATER)
    expect(intraday.highWaterMark).toBe(51500)
  })

  it('measures later same-day trades against the prior day floor', () => {
    // +1500 then -3400 on the same day: intraday would have ratcheted the floor to
    // 49500 and breached; EOD still uses the start-of-day floor of 48000.
    const r = computeAccountStatus([tr('2026-11-02', '10:00', 1500), tr('2026-11-02', '11:00', -3400)], s, LATER)
    expect(r.balance).toBe(48100)
    expect(r.trailingBreached).toBe(false)
  })

  it('does not fold in the still-open current trading day', () => {
    const trades = [tr('2026-11-02', '10:00', 1000)]
    const sameDay = computeAccountStatus(trades, s, new Date('2026-11-02T15:00:00'))
    expect(sameDay.highWaterMark).toBe(50000)
    expect(sameDay.drawdownFloor).toBe(48000)
    const nextDay = computeAccountStatus(trades, s, new Date('2026-11-03T09:00:00'))
    expect(nextDay.highWaterMark).toBe(51000)
    expect(nextDay.drawdownFloor).toBe(49000)
  })

  it('treats 18:00 ET as the start of the next trading day', () => {
    // At 18:30 on Mon the current trading day is Tue, so Monday has closed.
    const r = computeAccountStatus([tr('2026-11-02', '10:00', 1000)], s, new Date('2026-11-02T18:30:00'))
    expect(r.highWaterMark).toBe(51000)
  })
})

describe('computeAccountStatus — payouts', () => {
  const eod = settings({ starting_balance: 50000, trailing_drawdown: 2000, trailing_locks_at_initial: true, trailing_lock_offset: 100, trailing_mode: 'eod' })

  it('same-day payout: the day close as traded still ratchets the HWM', () => {
    const r = computeAccountStatus(
      [tr('2026-11-02', '10:00', 1000), tr('2026-11-03', '10:00', 0)], eod, LATER,
      [{ date: '2026-11-02', amount: 500 }],
    )
    expect(r.highWaterMark).toBe(51000)
    expect(r.balance).toBe(50500)
    expect(r.drawdownFloor).toBe(49000)
    expect(r.totalPnl).toBe(1000)
    expect(r.totalPayouts).toBe(500)
    // The payout gets its own curve point at the post-payout equity.
    expect(r.equityCurve).toEqual([
      { date: '2026-11-02', equity: 51000, floor: 48000 },
      { date: '2026-11-02', equity: 50500, floor: 48000 },
      { date: '2026-11-03', equity: 50500, floor: 49000 },
    ])
  })

  it('payout on a day without trades lowers balance but not totalPnl or the HWM', () => {
    const r = computeAccountStatus([tr('2026-11-02', '10:00', 1000)], eod, LATER, [{ date: '2026-11-03', amount: 500 }])
    expect(r.highWaterMark).toBe(51000)
    expect(r.balance).toBe(50500)
    expect(r.totalPnl).toBe(1000)
    expect(r.totalPayouts).toBe(500)
  })

  it('intraday mode: payout does not lower the HWM', () => {
    const r = computeAccountStatus(
      [tr('2026-11-02', '10:00', 1000), tr('2026-11-03', '10:00', 0)], { ...eod, trailing_mode: 'intraday' }, LATER,
      [{ date: '2026-11-02', amount: 500 }],
    )
    expect(r.highWaterMark).toBe(51000)
    expect(r.balance).toBe(50500)
    expect(r.drawdownFloor).toBe(49000)
  })
})

describe('computeAccountStatus — daily loss limit', () => {
  const s = settings({ starting_balance: 50000, daily_loss_limit: 1000, daily_profit_target: 500 })
  const now = new Date('2026-11-02T14:00:00')

  it('reports used %, remaining and breach for the current trading day only', () => {
    const r = computeAccountStatus([tr('2026-10-30', '10:00', -5000), tr('2026-11-02', '10:00', -600), tr('2026-11-02', '11:00', -300)], s, now)
    expect(r.todayPnl).toBe(-900)
    expect(r.dailyLossUsedPct).toBeCloseTo(0.9)
    expect(r.dailyLossRemaining).toBe(100)
    expect(r.dailyLimitBreached).toBe(false)
  })

  it('breaches at exactly the limit and clamps remaining at 0', () => {
    const r = computeAccountStatus([tr('2026-11-02', '10:00', -600), tr('2026-11-02', '11:00', -500)], s, now)
    expect(r.dailyLimitBreached).toBe(true)
    expect(r.dailyLossRemaining).toBe(0)
  })

  it('counts a Sunday-evening trade toward Monday', () => {
    const r = computeAccountStatus([tr('2026-11-01', '19:00', -1000)], s, now)
    expect(r.todayPnl).toBe(-1000)
    expect(r.dailyLimitBreached).toBe(true)
  })

  it('profit target is hit on a green day', () => {
    const r = computeAccountStatus([tr('2026-11-02', '10:00', 600)], s, now)
    expect(r.dailyProfitHit).toBe(true)
    expect(r.dailyLossRemaining).toBe(1600) // today's gain plus the full limit
  })
})

describe('computeAccountStatus — MAE excursions (intraday)', () => {
  const s = settings({ starting_balance: 50000, trailing_drawdown: 2000, trailing_locks_at_initial: true, trailing_mode: 'intraday' })
  const mnq = { side: 'long', asset_type: 'futures', entry_price: 20000, exit_qty: 1, point_value: 2 }

  it('a deep MAE breaches even when the trade closed green', () => {
    // 1000 points adverse x $2 = $2000 -> touches the 48000 floor.
    const r = computeAccountStatus([tr('2026-11-02', '10:00', 100, { ...mnq, mae_price: 19000 })], s, LATER)
    expect(r.trailingBreached).toBe(true)
  })

  it('ignores an implausible (>25% from entry) futures MAE', () => {
    // 50 looks like points typed into the price field.
    const r = computeAccountStatus([tr('2026-11-02', '10:00', 100, { ...mnq, mae_price: 50 })], s, LATER)
    expect(r.trailingBreached).toBe(false)
  })

  it('EOD mode ignores MAE entirely', () => {
    const r = computeAccountStatus([tr('2026-11-02', '10:00', 100, { ...mnq, mae_price: 19000 })], { ...s, trailing_mode: 'eod' }, LATER)
    expect(r.trailingBreached).toBe(false)
  })

  it('MFE ratchets the intraday HWM', () => {
    const r = computeAccountStatus([tr('2026-11-02', '10:00', 100, { ...mnq, mfe_price: 20500 })], s, LATER)
    expect(r.highWaterMark).toBe(51000) // 500 pts x $2 above the 50000 start
  })
})

describe('computePositionSize', () => {
  const base = { balance: 50000, riskPct: 1 }

  it('sizes from risk dollars / risk per contract', () => {
    const p = computePositionSize(base, 20000, 19990, 2)!
    expect(p.riskDollars).toBe(500)
    expect(p.stopPoints).toBe(10)
    expect(p.riskPerContract).toBe(20)
    expect(p.contracts).toBe(25)
    expect(p.cappedByMax).toBe(false)
  })

  it('caps at max contracts', () => {
    const p = computePositionSize({ ...base, maxContracts: 5 }, 20000, 19990, 2)!
    expect(p.contracts).toBe(5)
    expect(p.uncappedContracts).toBe(25)
    expect(p.cappedByMax).toBe(true)
  })

  it('returns zero contracts when one contract already exceeds the risk', () => {
    const p = computePositionSize(base, 20000, 19700, 2)! // 300 pts x $2 = $600 > $500
    expect(p.contracts).toBe(0)
  })

  it('floors a fractional max; a max below 1 means no cap', () => {
    expect(computePositionSize(base, 20000, 19990, 2, 2.7)!.contracts).toBe(2)
    expect(computePositionSize(base, 20000, 19990, 2, 0.5)!.contracts).toBe(25)
  })

  // 0.6% of $50,000 is $300, but the plan allows a $185 loss: sizes follow the $185.
  it("never sizes past the plan's max loss per trade", () => {
    const plan = { balance: 50000, riskPct: 0.6, maxContracts: 2, maxLoss: 185 }
    const size = (points: number) => {
      const p = computePositionSize(plan, 26000, 26000 - points, 2)!
      return [p.contracts, p.atRisk]
    }
    expect(size(43.75)).toEqual([2, 175])
    expect(size(46.25)).toEqual([2, 185]) // exactly the limit still fits
    expect(size(46.5)).toEqual([1, 93])
    expect(size(60)).toEqual([1, 120])
    expect(size(92.5)).toEqual([1, 185])
    expect(size(100)).toEqual([0, 0])
    expect(computePositionSize(plan, 26000, 25940, 2)!.riskDollars).toBe(185)
  })

  it("keeps the account's risk % when it is the lower limit, or when the plan has none", () => {
    expect(tradeRiskLimit(50000, 0.6, 185)).toEqual({ dollars: 185, fromPlan: true })
    expect(tradeRiskLimit(50000, 0.6, 500)).toEqual({ dollars: 300, fromPlan: false })
    expect(tradeRiskLimit(50000, 0.6, 300)).toEqual({ dollars: 300, fromPlan: false })
    expect(tradeRiskLimit(50000, 0.6)).toEqual({ dollars: 300, fromPlan: false })
    expect(computePositionSize({ balance: 50000, riskPct: 0.6, maxLoss: null }, 26000, 25940, 2)!.contracts).toBe(2)
  })

  it('reports the dollars really at risk, not the limit', () => {
    const p = computePositionSize({ ...base, maxContracts: 5 }, 20000, 19990, 2)! // $20 a contract
    expect(p.riskDollars).toBe(500)
    expect(p.atRisk).toBe(100)
  })

  it('returns null for a zero stop distance or non-positive balance', () => {
    expect(computePositionSize(base, 20000, 20000, 2)).toBeNull()
    expect(computePositionSize({ ...base, balance: 0 }, 20000, 19990, 2)).toBeNull()
  })
})

describe('computeExecutionStats / computeCommissionDrag', () => {
  const t = (o: Partial<ExecutionTrade>): ExecutionTrade => ({
    side: 'long', entry_price: 100, exit_price: 105, exit_qty: 1, point_value: 1,
    net_pnl: 3, gross_pnl: 5, fees: 2, mae_price: null, mfe_price: null, ...o,
  })
  const trades = [
    t({ mae_price: 98, mfe_price: 110 }),                                                       // mae 2, mfe 10, captured 5
    t({ side: 'short', exit_price: 96, gross_pnl: 4, net_pnl: 1, fees: 3, mae_price: 103, mfe_price: 90 }), // mae 3, mfe 10, captured 4
    t({ net_pnl: -10, gross_pnl: -8, fees: 2 }),                                              // no MAE/MFE
  ]

  it('averages excursions over trades that have them', () => {
    const s = computeExecutionStats(trades)
    expect(s.count).toBe(2)
    expect(s.avgMae).toBe(2.5)
    expect(s.avgMfe).toBe(10)
    expect(s.avgCaptured).toBe(4.5)
    expect(s.exitEfficiency).toBeCloseTo(0.45)
    expect(s.edgeRatio).toBe(4)
  })

  it('returns empty stats when nothing has MAE/MFE', () => {
    const s = computeExecutionStats([t({})])
    expect(s.count).toBe(0)
    expect(s.exitEfficiency).toBeNull()
  })

  it('computes fee drag and fees per contract', () => {
    const d = computeCommissionDrag(trades)
    expect(d.totalFees).toBe(7)
    expect(d.grossPnl).toBe(1)
    expect(d.netPnl).toBe(-6)
    expect(d.dragPct).toBe(7)
    expect(d.contracts).toBe(3)
    expect(d.feesPerContract).toBe(2.33)
  })
})

describe('etCalendarDate', () => {
  it('uses the ET calendar date with no 18:00 rollover', async () => {
    const { etCalendarDate } = await import('../risk')
    // 2026-12-31 19:30 ET (EST, UTC-5) = 2027-01-01 00:30 UTC
    expect(etCalendarDate(new Date('2027-01-01T00:30:00Z'))).toBe('2026-12-31')
    // 2026-07-04 23:59 ET (EDT, UTC-4) = 2026-07-05 03:59 UTC
    expect(etCalendarDate(new Date('2026-07-05T03:59:00Z'))).toBe('2026-07-04')
  })
})
