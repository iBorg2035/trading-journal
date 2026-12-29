import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { etHHMM, etToEpoch, londonOpen, PRACTICE_STARTS, referenceLevels, type Bar } from '@/lib/replay'
import { londonOpens, sessionFor, sessionHours } from '@/lib/sessions'
import { emptyProject, files, signIn } from './project'

describe("London's open", () => {
  it.each([
    ['2026-12-28', '03:00'], ['2026-07-01', '03:00'],
    ['2027-03-12', '03:00'], ['2027-03-15', '04:00'], ['2027-03-26', '04:00'], ['2027-03-29', '03:00'],
    ['2027-10-29', '03:00'], ['2027-11-01', '04:00'], ['2027-11-05', '04:00'], ['2027-11-08', '03:00'],
  ])('%s: %s ET', (day, et) => {
    expect(etHHMM(londonOpen(day))).toBe(et)
    expect([londonOpens(day), sessionHours('london', day), sessionHours('asia', day)]).toEqual([et, `${et}–07:00`, `18:00–${et}`])
    expect([sessionFor(et, day), sessionFor(`0${Number(et[1]) - 1}:59:59`, day)]).toEqual(['london', 'asia'])
    expect(PRACTICE_STARTS.find(s => s.key === 'london')!.at(day)).toBe(londonOpen(day))
  })

  it('uses the usual hours for a date it cannot read', () => {
    for (const d of [null, undefined, '', '2026-1', '2026-13-45']) expect(londonOpens(d)).toBe('03:00')
  })

  const levels = (day: string, bars: [string, number, number][]) => {
    const all = bars.map(([et, h, l]): Bar => [etToEpoch(day, et), l, h, l, h, 1])
    return Object.fromEntries(referenceLevels(day, all, []).map(l => [l.key, [l.price, etHHMM(l.knownAt)]]))
  }

  it('gives the hour before it to Asia, and ends London after four hours', () => {
    expect(levels('2026-12-28', [['01:00', 110, 100], ['02:59', 120, 90], ['03:00', 108, 101], ['06:59', 109, 102], ['07:00', 130, 80]]))
      .toMatchObject({ ash: [120, '03:00'], asl: [90, '03:00'], lnh: [109, '07:00'], lnl: [101, '07:00'] })
  })

  it("follows London's clock when only New York's has changed", () => {
    expect(levels('2027-03-15', [['01:00', 110, 100], ['03:59', 120, 90], ['04:00', 108, 101], ['07:59', 109, 102], ['08:00', 130, 80]]))
      .toMatchObject({ ash: [120, '04:00'], asl: [90, '04:00'], lnh: [109, '08:00'], lnl: [101, '08:00'] })
  })
})

describe("the database's sessions", () => {
  const MIGRATION = '20261228000100_london_open.sql'
  let db: PGlite
  const rows = async (table: string) => (await db.query<{ time: string; session: string }>(`select time::text, session from ${table} order by time`)).rows.map(r => [r.time, r.session])

  beforeAll(async () => {
    db = await emptyProject()
    await db.exec(files.filter(f => f.name < MIGRATION).map(f => f.sql).join(''))
    const me = await signIn(db)
    // The old rule filled in every session, except 02:15, put under NY AM by hand. On
    // 2027-03-15 London opens at 4:00.
    for (const table of ['trades', 'backtest_trades']) {
      await db.exec(`insert into ${table} (user_id, symbol, asset_type, side, date, time, entry_price, session)
        select '${me}', 'MNQ', 'futures', 'long', d::date, t::time, 20000, s
        from (values ('2030-01-07', '01:59:59', null), ('2030-01-07', '02:00:00', null), ('2030-01-07', '02:15:00', 'ny_am'), ('2030-01-07', '02:59:59', null),
          ('2030-01-07', '03:00:00', null), ('2030-01-07', '07:00:00', null), ('2027-03-15', '03:30:00', null), ('2027-03-15', '04:00:00', null)) v(d, t, s)`)
    }
  }, 60_000)
  afterAll(() => db?.close())

  it('moves trades from before the open to Asia, and no others', async () => {
    const at = (early: string) => [['01:59:59', 'asia'], ['02:00:00', early], ['02:15:00', 'ny_am'], ['02:59:59', early], ['03:00:00', 'london'], ['03:30:00', early], ['04:00:00', 'london'], ['07:00:00', 'ny_pre']]
    expect(await rows('trades')).toEqual(at('london'))
    await db.exec(files.filter(f => f.name >= MIGRATION).map(f => f.sql).join(''))
    expect(await rows('trades')).toEqual(at('asia'))
    expect(await rows('backtest_trades')).toEqual(at('asia'))
  })

  it('fills in a new trade by its date', async () => {
    const add = async (day: string) => (await db.query<{ session: string }>(`insert into trades (user_id, symbol, asset_type, side, date, time, entry_price)
      select user_id, 'MNQ', 'futures', 'long', '${day}', '03:30', 20000 from trades limit 1 returning session`)).rows[0].session
    expect([await add('2027-03-12'), await add('2027-03-15'), await add('2027-03-29')]).toEqual(['london', 'asia', 'london'])
  })

  it('agrees with the site at every hour and half hour from 2026 to 2032', async () => {
    const { rows: all } = await db.query<{ d: string; t: string; s: string }>(`select x::date::text d, x::time::text t, public.session_for(x::time, x::date) s
      from generate_series(timestamp '2026-01-01', timestamp '2032-12-31 23:30', interval '30 minutes') x`)
    expect(all).toHaveLength(2557 * 48)
    expect(all.filter(r => sessionFor(r.t, r.d) !== r.s)).toEqual([])
  })
})
