import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }))

import { zonedToET, futuresRoot, isSyncFuturesExport } from '@/lib/importFormat'
import { normalize, parseRows } from '@/components/ImportModal'

describe('zonedToET', () => {
  it('converts zoned timestamps to the ET calendar date and wall time', () => {
    expect(zonedToET('2026-11-18T12:40:01.311000+00:00')).toEqual({ date: '2026-11-18', time: '07:40:01' })
    expect(zonedToET('2026-11-23T00:30:00Z')).toEqual({ date: '2026-11-22', time: '19:30:00' }) // Sunday evening ET
    expect(zonedToET('2026-07-01T13:30:00Z')).toEqual({ date: '2026-07-01', time: '09:30:00' }) // EDT
    expect(zonedToET('2026-11-18T09:30:00-0500')).toEqual({ date: '2026-11-18', time: '09:30:00' })
    expect(zonedToET('2026-11-18T05:00:00Z')).toEqual({ date: '2026-11-18', time: '00:00:00' }) // midnight is 00, not 24
  })

  it('leaves zone-less values alone', () => {
    expect(zonedToET('2026-11-18 09:30:00')).toBeNull()
    expect(zonedToET('09:30')).toBeNull()
  })
})

describe('futuresRoot', () => {
  it('drops contract months for known roots only', () => {
    expect(futuresRoot('MNQZ6')).toBe('MNQ')
    expect(futuresRoot('/mesh26')).toBe('MES')
    expect(futuresRoot('MNQ')).toBe('MNQ')
    expect(futuresRoot('ABCZ6')).toBe('ABCZ6')
  })
})

describe('SyncFutures export', () => {
  const header = 'Trading Date,Symbol,Direction,Outcome,Entry Time,Exit Time,Entry Price,Exit Price,Quantity,Gross P&L,Net P&L,Commission,Fees,Duration (s),Playbook,Tags,Rating,Notes,Lessons Learned,Reviewed'.split(',')
  // Made-up rows in the export's exact layout.
  const rows = [
    ['2026-11-18', 'MNQZ6', 'long', 'loss', '2026-11-18T14:40:01.311000+00:00', '2026-11-18T14:41:57.897000+00:00', '27250.0000', '27194.0000', '2.0000', '-224.00', '-226.08', '2.0800', '', '116', 'ORB', 'a+, trend', '', 'note', '', 'No'],
    // Sunday 19:05 ET: the export calls it Monday's session; the journal stores Sunday 19:05.
    ['2026-11-23', 'MNQZ6', 'short', 'win', '2026-11-23T00:05:00+00:00', '2026-11-23T00:20:00+00:00', '27000', '26950', '1', '100.00', '98.96', '1.04', '', '900', '', '', '', '', '', 'Yes'],
  ]

  it('is recognised and parsed into journal rows', () => {
    expect(isSyncFuturesExport(header)).toBe(true)
    expect(isSyncFuturesExport(['date', 'symbol'])).toBe(false)
    const { rows: out, errors, warnings } = parseRows(rows, normalize(header))
    expect(errors).toEqual([])
    expect(warnings).toEqual([])
    expect(out[0]).toMatchObject({
      date: '2026-11-18', time: '09:40:01', exit_time: '09:41:57', symbol: 'MNQ', side: 'long',
      entry_price: 27250, exit_price: 27194, entry_qty: 2, exit_qty: 2, fees: 2.08, point_value: 2,
      playbook: 'ORB', setup_tags: 'a+, trend', notes: 'note',
    })
    expect(out[1]).toMatchObject({ date: '2026-11-22', time: '19:05:00', exit_time: '19:20:00', side: 'short', fees: 1.04 })
  })

  it('adds separate fees and commission columns', () => {
    const h = ['date', 'symbol', 'side', 'entry_price', 'exit_price', 'fees', 'commission']
    const { rows: out, warnings } = parseRows([['2026-11-18', 'MNQ', 'long', '100', '101', '0.50', '-1.04']], normalize(h))
    expect(out[0].fees).toBe(1.54)
    expect(warnings.some(w => /added together/.test(w))).toBe(true)
  })

  it('warns about fees and commission once per file, not per row', () => {
    const h = ['date', 'symbol', 'side', 'entry_price', 'exit_price', 'fees', 'commission']
    const row = ['2026-11-18', 'MNQ', 'long', '100', '101', '0.50', '1.04']
    const { warnings } = parseRows([row, row, row], normalize(h))
    expect(warnings.filter(w => /added together/.test(w))).toEqual([expect.stringContaining('3 rows have both Fees and Commission')])
  })
})
