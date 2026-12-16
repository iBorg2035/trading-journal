import { describe, it, expect } from 'vitest'
import { combineSplitFills, indexSplitFills, statsTrades, spreadToFills } from '@/lib/splitFills'

// Shaped like the journal's rows. Values from real split positions (fills a tick apart).
const IMPORT = '2026-12-01T10:49:04.123456+00:00'
const row = (over: Record<string, unknown> = {}) => ({
  id: 'a', account_id: 'acct-14', date: '2026-11-18', time: '12:47:06', symbol: 'MNQ', side: 'long',
  created_at: IMPORT, entry_price: 27191.75, exit_price: 27112, entry_qty: 1, exit_qty: 1,
  point_value: 2, fees: 1.04, gross_pnl: -159.5, net_pnl: -160.54, exit_time: null as string | null,
  mae_price: null as number | null, mfe_price: null as number | null,
  strategy: null as string | null, edges: [] as string[],
  ...over,
})

describe('combineSplitFills', () => {
  it('joins the pieces of one position: contracts, fees and P&L added, prices averaged', () => {
    const out = combineSplitFills([
      row(),
      row({ id: 'b', entry_price: 27192, exit_price: 27111.75, gross_pnl: -160.5, net_pnl: -161.54 }),
    ])
    expect(out).toHaveLength(1)
    const p = out[0]
    expect(p).toMatchObject({
      id: 'a', fill_ids: ['b'], entry_qty: 2, exit_qty: 2, fees: 2.08,
      entry_price: 27191.875, exit_price: 27111.875, gross_pnl: -320, net_pnl: -322.08,
    })
    // Still consistent: (exit − entry) × contracts × point value − fees = net.
    expect((p.exit_price - p.entry_price) * p.exit_qty * p.point_value - p.fees).toBeCloseTo(p.net_pnl, 6)
  })

  it('weights prices by contracts', () => {
    const [p] = combineSplitFills([
      row({ entry_qty: 2, exit_qty: 2, entry_price: 100, exit_price: 110 }),
      row({ id: 'b', entry_qty: 1, exit_qty: 1, entry_price: 103, exit_price: 104 }),
    ])
    expect(p.entry_price).toBe(101)
    expect(p.exit_price).toBe(108)
    expect(p.entry_qty).toBe(3)
  })

  it('leaves a trade saved twice (an import, then the trade form) as two rows', () => {
    const out = combineSplitFills([
      row(),
      row({ id: 'b', created_at: '2026-12-01T10:51:26.000001+00:00' }),
    ])
    expect(out.map(t => t.id)).toEqual(['a', 'b'])
    expect(out.every(t => t.fill_ids.length === 0)).toBe(true)
  })

  it('leaves two trades seconds apart, other accounts, symbols and sides alone', () => {
    const out = combineSplitFills([
      row(),
      row({ id: 'b', time: '12:47:13' }),
      row({ id: 'c', account_id: 'acct-12' }),
      row({ id: 'd', symbol: 'NQ' }),
      row({ id: 'e', side: 'short' }),
    ])
    expect(out).toHaveLength(5)
  })

  it('never joins rows it cannot tell apart: no seconds, no account, no insert time', () => {
    expect(combineSplitFills([row({ time: '09:31:00' }), row({ id: 'b', time: '09:31:00' })])).toHaveLength(2)
    expect(combineSplitFills([row({ time: '09:31' }), row({ id: 'b', time: '09:31' })])).toHaveLength(2)
    expect(combineSplitFills([row({ account_id: null }), row({ id: 'b', account_id: null })])).toHaveLength(2)
    expect(combineSplitFills([row({ created_at: undefined }), row({ id: 'b', created_at: undefined })])).toHaveLength(2)
  })

  it('takes the last exit, counting one after midnight as later', () => {
    const [p] = combineSplitFills([
      row({ time: '23:50:10', exit_time: '23:58:00' }),
      row({ id: 'b', time: '23:50:10', exit_time: '00:05:00' }),
    ])
    expect(p.exit_time).toBe('00:05:00')
    const [q] = combineSplitFills([
      row({ exit_time: '12:49:00' }),
      row({ id: 'b', exit_time: null }),
      row({ id: 'c', exit_time: '12:58:40' }),
    ])
    expect(q.exit_time).toBe('12:58:40')
    expect(q.fill_ids).toEqual(['b', 'c'])
  })

  it('keeps the most extreme worst/best prices for the direction', () => {
    const [long] = combineSplitFills([
      row({ mae_price: 27180, mfe_price: 27200 }),
      row({ id: 'b', mae_price: 27170, mfe_price: 27210 }),
    ])
    expect(long).toMatchObject({ mae_price: 27170, mfe_price: 27210 })
    const [short] = combineSplitFills([
      row({ side: 'short', mae_price: 27200, mfe_price: 27100 }),
      row({ id: 'b', side: 'short', mae_price: 27210, mfe_price: 27090 }),
    ])
    expect(short).toMatchObject({ mae_price: 27210, mfe_price: 27090 })
  })

  it("fills a field the first piece lacks and unions lists of names", () => {
    const [p] = combineSplitFills([
      row({ edges: ['orb'] }),
      row({ id: 'b', strategy: 'ORB', edges: ['orb', 'fvg'] }),
    ])
    expect(p.strategy).toBe('ORB')
    expect(p.edges).toEqual(['orb', 'fvg'])
  })

  it('keeps the rows’ order, each position at its first piece', () => {
    const out = combineSplitFills([
      row({ id: 'x', time: '09:00:01', created_at: 'other' }),
      row(),
      row({ id: 'y', time: '13:00:05' }),
      row({ id: 'b' }),
    ])
    expect(out.map(t => t.id)).toEqual(['x', 'a', 'y'])
    expect(out.map(t => t.fill_ids)).toEqual([[], ['b'], []])
  })
})

describe('indexSplitFills', () => {
  it("maps every saved row to its position", () => {
    const a = row(), b = row({ id: 'b' }), c = row({ id: 'c', time: '13:00:05' })
    const { positions, positionOf } = indexSplitFills([a, b, c])
    expect(positions).toHaveLength(2)
    expect(positionOf.get(a)).toBe(positionOf.get(b))
    expect(positionOf.get(c)).not.toBe(positionOf.get(a))
    expect(positionOf.get(c)!.fill_ids).toEqual([])
  })
})

describe('statsTrades', () => {
  const copies = [
    row(), row({ id: 'b', entry_price: 27192 }),
    // The copier's fills on another account: its own import, its own split.
    row({ id: 'c', account_id: 'acct-12', created_at: 'later' }), row({ id: 'd', account_id: 'acct-12', created_at: 'later', entry_price: 27192 }),
  ]
  it('joins split fills in every view', () => {
    expect(statsTrades(copies, 'all').map(t => t.id)).toEqual(['a', 'c'])
  })
  it('then counts copies once in the copies-once view', () => {
    const out = statsTrades(copies, 'lead')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ id: 'a', fill_ids: ['b'], entry_qty: 2 })
  })
})

describe('spreadToFills', () => {
  it('copies a position’s result to its other pieces', () => {
    const out = spreadToFills(new Map([['a', ['tilt']]]), [{ id: 'a', fill_ids: ['b'] }, { id: 'c', fill_ids: [] }])
    expect(out.get('b')).toEqual(['tilt'])
    expect(out.has('c')).toBe(false)
  })
})
