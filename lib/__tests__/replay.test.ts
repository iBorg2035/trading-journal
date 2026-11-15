import { describe, it, expect } from 'vitest'
import { etToEpoch, etHHMM, etYMD, aggregate, firstTouch, type Bar } from '@/lib/replay'

const utc = (iso: string) => Date.parse(iso) / 1000

describe('ET time helpers across DST', () => {
  it('converts ET wall clock to UTC on both sides of spring-forward (2026-03-08)', () => {
    expect(etToEpoch('2026-03-06', '09:30')).toBe(utc('2026-03-06T14:30:00Z')) // EST
    expect(etToEpoch('2026-03-09', '09:30')).toBe(utc('2026-03-09T13:30:00Z')) // EDT
    // Same night: 01:30 EST and 03:30 EDT are one real hour apart.
    expect(etToEpoch('2026-03-08', '03:30') - etToEpoch('2026-03-08', '01:30')).toBe(3600)
  })
  it('converts across fall-back (2026-11-01)', () => {
    expect(etToEpoch('2026-10-30', '09:30')).toBe(utc('2026-10-30T13:30:00Z'))
    expect(etToEpoch('2026-11-02', '09:30')).toBe(utc('2026-11-02T14:30:00Z'))
  })
  it('etHHMM / etYMD read back the ET wall clock', () => {
    for (const [d, t] of [['2026-03-06', '09:30'], ['2026-03-09', '09:30'], ['2026-11-02', '23:45'], ['2026-07-01', '18:00']]) {
      const e = etToEpoch(d, t)
      expect(etHHMM(e)).toBe(t)
      expect(etYMD(e)).toBe(d)
    }
    // 03:00Z on Nov 3 is still Nov 2 in New York.
    expect(etYMD(utc('2026-11-03T03:00:00Z'))).toBe('2026-11-02')
  })
})

const bar = (t: number, o: number, h: number, l: number, c: number): Bar => [t, o, h, l, c, 1]

describe('aggregate', () => {
  it('buckets to the ET clock, not UTC (4h on an EST day)', () => {
    // UTC 4h buckets would start at 07:00 ET in winter; ET buckets start at 08:00.
    const a = etToEpoch('2026-01-15', '07:59'), b = etToEpoch('2026-01-15', '08:00')
    const out = aggregate([bar(a, 1, 2, 0.5, 1.5), bar(b, 10, 11, 9, 10.5)], 240)
    expect(out.map(c => c.time)).toEqual([etToEpoch('2026-01-15', '04:00'), etToEpoch('2026-01-15', '08:00')])
  })
  it('builds OHLC per bucket and a partial last candle up to the cursor', () => {
    const t0 = etToEpoch('2026-03-09', '09:30')
    const bars = Array.from({ length: 10 }, (_, i) => bar(t0 + i * 60, 100 + i, 101 + i, 99 + i, 100.5 + i))
    const full = aggregate(bars, 5)
    expect(full).toEqual([
      { time: t0, open: 100, high: 105, low: 99, close: 104.5 },
      { time: t0 + 300, open: 105, high: 110, low: 104, close: 109.5 },
    ])
    const partial = aggregate(bars, 5, t0 + 6 * 60)
    expect(partial[1]).toEqual({ time: t0 + 300, open: 105, high: 107, low: 104, close: 106.5 })
  })
})

describe('firstTouch', () => {
  const t0 = etToEpoch('2026-03-09', '09:30')
  const bars = [bar(t0, 100, 101, 99, 100), bar(t0 + 60, 100, 103, 100, 102), bar(t0 + 120, 102, 106, 102, 105)]
  it('finds the first bar at/after the stamp whose range contains the price', () => {
    expect(firstTouch(bars, 104, t0)).toBe(t0 + 120)
    expect(firstTouch(bars, 100, t0 + 60)).toBe(t0 + 60) // not the earlier bar
  })
  it('returns null when the price is never touched within the window', () => {
    expect(firstTouch(bars, 200, t0)).toBeNull()
    expect(firstTouch(bars, 104, t0, 1)).toBeNull()
  })
})
