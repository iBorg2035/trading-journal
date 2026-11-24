import { describe, it, expect } from 'vitest'
import { collapseCopies } from '@/lib/copies'

const t = (account_id: string | null, time: string | null, entry_price: number, side = 'long', date = '2026-11-16', symbol = 'MNQ') =>
  ({ account_id, time, entry_price, side, date, symbol })

describe('collapseCopies', () => {
  it('keeps one row per copied trade despite slippage between accounts', () => {
    const rows = [
      t('a', '09:32:05', 27538.75),
      t('b', '09:32:06', 27549.75), // 11 pts of slippage, 1 s later: a copy
      t('c', '09:32:07', 27553),    // a copy too
      t('a', '09:37:00', 27578),    // a new trade
    ]
    expect(collapseCopies(rows)).toEqual([rows[0], rows[3]])
  })

  it('never merges two trades on the same account', () => {
    const rows = [t('a', '09:32:00', 27500), t('a', '09:32:30', 27501)]
    expect(collapseCopies(rows)).toHaveLength(2)
  })

  it('needs the same side and symbol, a close time and a close price', () => {
    expect(collapseCopies([t('a', '09:32:00', 27500), t('b', '09:32:10', 27500, 'short')])).toHaveLength(2)
    expect(collapseCopies([t('a', '09:32:00', 27500), t('b', '09:32:10', 27500, 'long', '2026-11-16', 'MES')])).toHaveLength(2)
    expect(collapseCopies([t('a', '09:32:00', 27500), t('b', '09:33:30', 27500)])).toHaveLength(2) // 90 s apart
    expect(collapseCopies([t('a', '09:32:00', 27500), t('b', '09:32:10', 27560)])).toHaveLength(2)  // 60 pts apart
  })

  it('keeps the earliest copy and the input order, and crosses midnight', () => {
    const rows = [t('b', '23:59:50', 27500, 'long', '2026-11-16'), t('a', '00:00:20', 27502, 'long', '2026-11-17'), t('x', null, 1)]
    expect(collapseCopies(rows)).toEqual([rows[0], rows[2]])
    const later = [t('b', '09:32:09', 27505), t('a', '09:32:01', 27500)]
    expect(collapseCopies(later)).toEqual([later[1]])
  })

  it('leaves trades without a time or account alone', () => {
    const rows = [t(null, '09:32:00', 27500), t(null, '09:32:00', 27500), t('a', null, 27500), t('b', null, 27500)]
    expect(collapseCopies(rows)).toHaveLength(4)
  })
})
