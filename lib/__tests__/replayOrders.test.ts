import { describe, it, expect } from 'vitest'
import { parseCSV } from '@/lib/csv'
import { backtestDupKeys, isReplayOrdersExport, parseReplayOrders, replayOrderSymbols, replaySymbol } from '@/lib/replayOrders'

const HEAD = 'Symbol,Side,Type,Quantity,Limit price,Stop price,Fill price,Take profit,Stop loss,Placing time,Closing time,Status,Commission'
const parse = (...lines: string[]) => {
  const [headers, ...rows] = parseCSV([HEAD, ...lines].join('\n'))
  return parseReplayOrders(headers, rows)
}
// A filled order on 2026-11-19; `placed` defaults to the fill's own bar.
const fill = (side: string, type: string, qty: number, price: number, at: string, placed = at) =>
  `CME_MINI:MNQ1!,${side},${type},${qty},${type === 'Limit' ? price : ''},${type === 'Stop' ? price : ''},${price},,,2026-11-19 ${placed}:00,2026-11-19 ${at}:00,Filled,`

// A real export (2026-12-19), newest first.
const REAL = `CME_MINI:MNQ1!,Buy,Stop,2,,27741,27741,,,2026-11-19 08:35:00,2026-11-19 09:30:00,Filled,
CME_MINI:MNQ1!,Sell,Market,2,,,27666,,,2026-11-19 08:35:00,2026-11-19 08:35:00,Filled,
CME_MINI:MNQ1!,Buy,Take Profit,2,27591,,,,,2026-11-19 08:35:00,,Cancelled,
CME_MINI:MNQ1!,Sell,Stop,2,,27677.25,27677.25,,,2026-11-19 07:25:00,2026-11-19 08:35:00,Filled,
CME_MINI:MNQ1!,Sell,Take Profit,2,27827.25,,,,,2026-11-19 07:25:00,,Cancelled,
CME_MINI:MNQ1!,Buy,Market,2,,,27752.25,,,2026-11-19 07:15:00,2026-11-19 07:15:00,Filled,
CME_MINI:MNQ1!,Buy,Stop Loss,2,,27861,,,,2026-11-19 06:45:00,,Cancelled,
CME_MINI:MNQ1!,Sell,Market,2,,,27786,,,2026-11-19 06:45:00,2026-11-19 06:45:00,Filled,
CME_MINI:MNQ1!,Buy,Limit,2,27723.5,,27723.5,,,2026-11-19 06:45:00,2026-11-19 07:15:00,Filled,
CME_MINI:MNQ1!,Sell,Stop Loss,2,,27574.25,,,,2026-11-19 04:30:00,,Cancelled,
CME_MINI:MNQ1!,Buy,Market,2,,,27700.25,,,2026-11-19 04:30:00,2026-11-19 04:30:00,Filled,
CME_MINI:MNQ1!,Sell,Limit,2,27825.25,,27825.25,,,2026-11-19 04:30:00,2026-11-19 06:30:00,Filled,
CME_MINI:MNQ1!,Buy,Limit,2,27604.75,,,,,2026-11-19 04:30:00,,Cancelled,`

describe('format detection', () => {
  it('knows the orders export from "List of trades"', () => {
    expect(isReplayOrdersExport(HEAD.split(','))).toBe(true)
    expect(isReplayOrdersExport(['Trade number', 'Type', 'Date and time', 'Signal', 'Price USD'])).toBe(false)
  })

  it('reads the symbol', () => {
    expect(replaySymbol('CME_MINI:MNQ1!')).toBe('MNQ')
    expect(replaySymbol('CME_MINI:MNQZ2026')).toBe('MNQ')
    expect(replaySymbol('NASDAQ:AAPL')).toBe('AAPL')
    expect(replayOrderSymbols(['Symbol'], [['CME_MINI:MNQ1!'], ['CME_MINI:MES1!'], ['CME_MINI:MNQ1!']])).toEqual(['MNQ', 'MES'])
  })
})

describe('parseReplayOrders', () => {
  it('pairs a real export into its four trades, with stops and targets', () => {
    const { rows, warnings, errors } = parse(REAL)
    expect(errors).toEqual([])
    expect(warnings).toEqual([])
    expect(rows.map(r => [r.side, r.time, r.entry_price, r.exit_time, r.exit_price, r.exit_qty, r.stop_loss, r.take_profit])).toEqual([
      ['long', '04:30:00', 27700.25, '06:30:00', 27825.25, 2, 27574.25, 27825.25],
      ['short', '06:45:00', 27786, '07:15:00', 27723.5, 2, 27861, 27723.5],
      ['long', '07:15:00', 27752.25, '08:35:00', 27677.25, 2, 27677.25, 27827.25],
      ['short', '08:35:00', 27666, '09:30:00', 27741, 2, 27741, 27591],
    ])
    expect(rows.map(r => r.session)).toEqual(['london', 'london', 'ny_pre', 'ny_pre'])
    expect(rows[0]).toMatchObject({ date: '2026-11-19', notes: 'Entry: Buy market order. Exit: Sell limit order', mae_price: null, mfe_price: null, fileCommission: 0 })
  })

  it('combines scale-ins and scale-outs at average prices', () => {
    const { rows, warnings } = parse(
      fill('Sell', 'Market', 2, 130, '10:20'), fill('Sell', 'Market', 1, 121, '10:15'),
      fill('Buy', 'Market', 1, 106, '10:05'), fill('Buy', 'Market', 2, 100, '10:00'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ side: 'long', entry_price: 102, exit_price: 127, exit_qty: 3, time: '10:00:00', exit_time: '10:20:00' })
    expect(warnings).toHaveLength(1)
  })

  it('splits an order that reverses the position', () => {
    const { rows } = parse(
      fill('Buy', 'Market', 1, 90, '10:20'), fill('Sell', 'Market', 3, 110, '10:10'), fill('Buy', 'Market', 2, 100, '10:00'),
      fill('Buy', 'Market', 0.5, 80, '09:50'), fill('Sell', 'Market', 0.5, 85, '09:40'))
    expect(rows.map(r => [r.side, r.entry_price, r.exit_price, r.exit_qty])).toEqual([
      ['short', 85, 80, 0.5], ['long', 100, 110, 2], ['short', 110, 90, 1],
    ])
  })

  it('treats the market order as the entry when its bracket fills in the same bar', () => {
    for (const lines of [
      [fill('Buy', 'Stop', 1, 105, '10:00'), fill('Sell', 'Market', 1, 100, '10:00')],
      [fill('Sell', 'Market', 1, 100, '10:00'), fill('Buy', 'Stop', 1, 105, '10:00')],
    ]) {
      const { rows, warnings } = parse(...lines)
      expect(rows[0]).toMatchObject({ side: 'short', entry_price: 100, exit_price: 105, stop_loss: 105 })
      expect(warnings).toEqual([])
    }
  })

  it('warns when a same-bar entry and exit cannot be told apart', () => {
    const { rows, warnings } = parse(fill('Sell', 'Stop', 1, 95, '10:00'), fill('Buy', 'Limit', 1, 100, '10:00'))
    expect(rows[0].side).toBe('long')
    expect(warnings[0]).toContain('which came first')
  })

  it('leaves out a position that is still open', () => {
    const { rows, errors } = parse(fill('Buy', 'Market', 1, 100, '11:00'), fill('Sell', 'Market', 1, 110, '10:10'), fill('Buy', 'Market', 1, 100, '10:00'))
    expect(rows).toHaveLength(1)
    expect(errors[0]).toContain('never fully closed')
  })

  it('does not record a trailed stop in profit as the planned stop', () => {
    const { rows } = parse(fill('Sell', 'Stop', 1, 108, '10:30', '10:10'), fill('Buy', 'Market', 1, 100, '10:00'))
    expect(rows[0]).toMatchObject({ exit_price: 108, stop_loss: null })
  })

  it('refuses the whole file when a fill is unreadable', () => {
    const { rows, errors } = parse(fill('Sell', 'Market', 1, 110, '10:10'), 'CME_MINI:MNQ1!,Buy,Market,1,,,,,,2026-11-19 10:00:00,2026-11-19 10:00:00,Filled,')
    expect(rows).toEqual([])
    expect(errors[0]).toContain('Row 3')
  })

  it('reports a file with no fills', () => {
    expect(parse('CME_MINI:MNQ1!,Buy,Limit,2,27604.75,,,,,2026-11-19 04:30:00,,Cancelled,').errors[0]).toContain('No filled orders')
  })
})

describe('backtestDupKeys', () => {
  const trade = { date: '2026-11-19', time: '10:05:00', side: 'long', entry_price: 100, exit_price: 110, exit_qty: 1, exit_time: '10:30:00' }
  const same = (a: string[], b: string[]) => a.some(k => b.includes(k))

  it('matches one trade across both exports', () => {
    const order = backtestDupKeys({ ...trade, placed_time: '10:00:00' })
    expect(same(order, backtestDupKeys({ ...trade, time: '10:00' }))).toBe(true)
    expect(same(order, backtestDupKeys({ ...trade, time: '10:00', exit_time: null }))).toBe(true)
  })

  it('keeps different trades apart', () => {
    expect(same(backtestDupKeys(trade), backtestDupKeys({ ...trade, time: '11:00:00', exit_time: '11:30:00' }))).toBe(false)
    expect(same(backtestDupKeys(trade), backtestDupKeys({ ...trade, exit_price: 111 }))).toBe(false)
  })
})
