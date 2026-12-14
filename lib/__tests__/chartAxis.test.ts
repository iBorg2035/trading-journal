import { describe, it, expect } from 'vitest'
import { dayTicks, shortDay, dayAxis } from '@/lib/chartAxis'

describe('equity x-axis', () => {
  it('ticks once per day, at its first point', () => {
    expect(dayTicks(['2026-09-30', '2026-09-30', '2026-10-01', '2026-10-01', '2026-10-02'])).toEqual([0, 2, 4])
  })
  it('thins long ranges', () => {
    const dates = Array.from({ length: 20 }, (_, i) => `2026-10-${String(i + 1).padStart(2, '0')}`)
    expect(dayTicks(dates, 5)).toEqual([0, 4, 8, 12, 16])
  })
  it('labels ticks and tooltips', () => {
    expect(shortDay('2026-10-02')).toBe('Oct 2')
    const a = dayAxis([{ date: '2026-09-30' }, { date: '2026-09-30' }, { date: '2026-10-01' }])
    expect(a.xAxis.ticks.map(a.xAxis.tickFormatter)).toEqual(['Sep 30', 'Oct 1'])
    expect(a.label(1)).toBe('2026-09-30')
  })
})
