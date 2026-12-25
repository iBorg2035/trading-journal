import { describe, it, expect } from 'vitest'
import { combineSplitFills, countTrades, indexSplitFills, statsRows, statsTrades, spreadToFills } from '@/lib/splitFills'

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
    // Both accounts filled in the same second: the account id decides (lib/copies).
    const out = statsTrades(copies, 'lead')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ id: 'c', fill_ids: ['d'], entry_qty: 2, copy_ids: ['a', 'b'] })
  })
})

// Each page loads trades in its own order (and Review, Risk and Calendar without the
// contracts). The totals must not depend on it.
describe('every page counts the same trades', () => {
  // A copier on four accounts: fills 0-2 s apart (many in the same second), each account
  // with its own result, some fills split in two, one trade saved twice.
  const rand = (() => { let x = 7; return () => (x = (x * 48271) % 2147483647) / 2147483647 })()
  const rows: ReturnType<typeof row>[] = []
  for (let n = 0; n < 60; n++) {
    const hh = String(5 + Math.floor(n / 10)).padStart(2, '0'), mm = String((n % 10) * 5).padStart(2, '0')
    for (const acct of ['acct-12', 'acct-14', 'acct-18', 'acct-19'].filter(() => rand() < 0.7)) {
      const at = `${hh}:${mm}:${String(10 + Math.floor(rand() * 3)).padStart(2, '0')}`
      const price = 27000 + n + Math.floor(rand() * 8) / 4
      const pieces = rand() < 0.2 ? 2 : 1
      for (let k = 0; k < pieces; k++) {
        const net = Math.round((rand() - 0.5) * 60000) / 100
        rows.push(row({
          id: `${acct}-${n}-${k}`, account_id: acct, time: at, side: n % 3 ? 'long' : 'short', created_at: `import-${acct}-${n % 4}`,
          entry_price: price + k * 0.25, entry_qty: k + 1, exit_qty: k + 1, gross_pnl: net + 2, net_pnl: net, fees: 2,
        }))
      }
    }
  }
  rows.push({ ...rows[0], id: 'typed-again', created_at: 'trade form' })

  const asc = (...keys: string[]) => (a: Record<string, unknown>, b: Record<string, unknown>) => {
    for (const k of keys) { const x = String(a[k]), y = String(b[k]); if (x !== y) return x < y ? -1 : 1 }
    return 0
  }
  const newestFirst = [...rows].sort((a, b) => -asc('date', 'time', 'created_at')(a, b) || asc('id')(a, b)) // Dashboard, Trades
  const oldestFirst = [...newestFirst].reverse()                                                             // Analytics
  const byId = [...rows].sort(asc('id')).map(r => {                                                          // Review, Risk
    const { entry_qty, exit_qty, ...rest } = r
    void entry_qty; void exit_qty
    return rest
  })
  const count = (list: Parameters<typeof statsTrades>[0]) => {
    const kept = statsTrades(list, 'lead') as unknown as { net_pnl: number; account_id: string; time: string }[]
    return { trades: kept.length, net: Math.round(kept.reduce((s, t) => s + t.net_pnl, 0) * 100) / 100,
      which: kept.map(t => `${t.time} ${t.account_id} ${t.net_pnl}`).sort() }
  }

  it('in the copies-once view, whatever order it loads them in', () => {
    const expected = count(newestFirst)
    expect(expected.trades).toBeLessThan(statsTrades(rows, 'all').length) // copies really are dropped
    expect(count(oldestFirst)).toEqual(expected)
    expect(count(byId)).toEqual(expected)
    for (let i = 0; i < 25; i++) {
      const shuffled = rows.map(r => ({ r, k: rand() })).sort((a, b) => a.k - b.k).map(x => x.r)
      expect(count(shuffled)).toEqual(expected)
    }
  })

  it('and the Trades list shows the saved rows of exactly those trades', () => {
    const list = statsRows(newestFirst, 'lead')
    const kept = statsTrades(newestFirst, 'lead')
    expect(list.map(r => r.id).sort()).toEqual(kept.flatMap(p => [p.id, ...p.fill_ids]).sort())
    expect(list.reduce((s, r) => s + r.net_pnl, 0)).toBeCloseTo(kept.reduce((s, p) => s + p.net_pnl, 0), 6)
    // Checked as positions again on the page, they are the same trades.
    expect(combineSplitFills(list)).toHaveLength(kept.length)
    // Every other saved row is reachable as someone's copy, once per position.
    const copies = new Set(list.flatMap(r => (r as unknown as { copy_ids: string[] }).copy_ids))
    expect(list.length + copies.size).toBe(rows.length)
    expect(statsRows(newestFirst, 'all')).toBe(newestFirst)
  })

  it('and its totals count a split position once, like the other pages', () => {
    for (const view of ['lead', 'all']) {
      const list = statsRows(newestFirst, view), kept = statsTrades(newestFirst, view)
      expect(list.length).toBeGreaterThan(kept.length) // some positions are saved as two rows
      expect(countTrades(list, indexSplitFills(list).positionOf)).toEqual({ trades: kept.length, wins: kept.filter(p => p.net_pnl > 0).length })
    }
  })
})

describe('countTrades', () => {
  const win = row({ net_pnl: 100 }), loss = row({ id: 'b', net_pnl: -40 }), other = row({ id: 'c', time: '12:50:11', net_pnl: -5 })
  const { positionOf } = indexSplitFills([win, loss, other])

  it('judges a split position on all its rows', () => {
    expect(countTrades([win, loss, other], positionOf)).toEqual({ trades: 2, wins: 1 })
  })
  it('or on the ones shown, when a filter leaves a piece out', () => {
    expect(countTrades([loss, other], positionOf)).toEqual({ trades: 2, wins: 0 })
    expect(countTrades([], positionOf)).toEqual({ trades: 0, wins: 0 })
  })
  it('does not call a breakeven a win over a rounding crumb', () => {
    const pieces = [row({ net_pnl: 0.1 }), row({ id: 'b', net_pnl: 0.2 }), row({ id: 'c', net_pnl: -0.3 })]
    expect(countTrades(pieces, indexSplitFills(pieces).positionOf)).toEqual({ trades: 1, wins: 0 })
  })
})

describe('spreadToFills', () => {
  it('copies a position’s result to its other pieces', () => {
    const out = spreadToFills(new Map([['a', ['tilt']]]), [{ id: 'a', fill_ids: ['b'] }, { id: 'c', fill_ids: [] }])
    expect(out.get('b')).toEqual(['tilt'])
    expect(out.has('c')).toBe(false)
  })
})
