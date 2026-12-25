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
    expect(collapseCopies(rows)).toMatchObject([rows[0], rows[3]])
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
    expect(collapseCopies(rows)).toMatchObject([rows[0], rows[2]])
    const later = [t('b', '09:32:09', 27505), t('a', '09:32:01', 27500)]
    expect(collapseCopies(later)).toMatchObject([later[1]])
  })

  it('keeps the same copy whatever order the rows come in, even when they fill in the same second', () => {
    // Real case (Dec 2): two accounts filled in the same second, one lost and one won.
    const lost = { ...t('acct-14', '08:51:16', 27500), net_pnl: -180 }
    const won = { ...t('acct-18', '08:51:16', 27500.25), net_pnl: 240 }
    expect(collapseCopies([lost, won])).toMatchObject([{ account_id: 'acct-14' }])
    expect(collapseCopies([won, lost])).toMatchObject([{ account_id: 'acct-14' }])
    // An earlier fill still comes first, whichever account it's on.
    const early = { ...t('acct-18', '08:51:15', 27500.25), net_pnl: 240 }
    expect(collapseCopies([lost, early])).toMatchObject([{ account_id: 'acct-18' }])
  })

  it('never hides an open position behind a closed copy, or the other way round', () => {
    const open = { ...t('a', '09:32:00', 27500), net_pnl: null }
    const closed = { ...t('b', '09:32:01', 27500), net_pnl: 50 }
    expect(collapseCopies([open, closed])).toHaveLength(2)
    expect(collapseCopies([open, { ...open, account_id: 'c' }])).toHaveLength(1)
  })

  it('leaves trades without a time or account alone', () => {
    const rows = [t(null, '09:32:00', 27500), t(null, '09:32:00', 27500), t('a', null, 27500), t('b', null, 27500)]
    expect(collapseCopies(rows)).toHaveLength(4)
  })
})

describe('collapseCopies for trade-order stats', () => {
  it('keeps the copy ids and puts every kept row in one sequence', async () => {
    const { collapseCopies, COPIES_SEQUENCE } = await import('@/lib/copies')
    const { computeBehavior } = await import('@/lib/behavior')
    const row = (id: string, account_id: string, time: string, exit_time: string, net_pnl: number) =>
      ({ id, account_id, date: '2026-11-18', time, exit_time, net_pnl, symbol: 'MNQ', side: 'long', entry_price: 21000 })
    // Trade 1 fills first on A (a loss), trade 2 fills first on B three minutes later.
    const trades = [
      row('a1', 'A', '09:35:00', '09:40:00', -100), row('b1', 'B', '09:35:01', '09:40:00', -100),
      row('b2', 'B', '09:43:00', '09:50:00', 50), row('a2', 'A', '09:43:02', '09:50:00', 50),
    ]
    const kept = collapseCopies(trades)
    expect(kept.map(t => [t.id, t.copy_ids, t.sequence_key])).toEqual([
      ['a1', ['b1'], COPIES_SEQUENCE], ['b2', ['a2'], COPIES_SEQUENCE],
    ])
    // One trader's day: the second trade is a re-entry after a loss, not trade #1 on B.
    const b = computeBehavior(kept)
    expect(b.afterLoss.count).toBe(1)
    expect(b.reentry.count).toBe(1)
  })
})
