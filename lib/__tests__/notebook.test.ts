import { describe, it, expect, beforeAll, afterAll } from 'vitest'

// The suite pins TZ=America/New_York, where zone-less formatting would ALSO give ET
// strings — so these tests would pass even if the explicit timeZone options were
// dropped. Run them in UTC (Vercel's server zone) so a missing timeZone fails.
// Node re-reads process.env.TZ when it changes. The modules are imported AFTER the
// switch: their Intl formatters are built at load time and would otherwise capture
// the New York default (verified: with a static import these tests pass even
// without the timeZone options).
const savedTZ = process.env.TZ
let etParts: typeof import('../notebook').etParts
let noteDay: typeof import('../notebook').noteDay
let fmtNoteTime: typeof import('../notebook').fmtNoteTime
let fmtDayKey: typeof import('../notebook').fmtDayKey
let etCalendarDate: typeof import('../risk').etCalendarDate
beforeAll(async () => {
  process.env.TZ = 'UTC'
  ;({ etParts, noteDay, fmtNoteTime, fmtDayKey } = await import('../notebook'))
  ;({ etCalendarDate } = await import('../risk'))
})
afterAll(() => { process.env.TZ = savedTZ })

describe('notebook ET helpers (process zone = UTC)', () => {
  it('really runs in UTC', () => {
    expect(new Date('2026-11-16T02:30:00Z').getHours()).toBe(2)
  })

  it('reads the ET date and time, not the process zone', () => {
    // 2026-11-16 02:30 UTC = 2026-11-15 21:30 EST
    expect(etParts('2026-11-16T02:30:00Z')).toEqual({ date: '2026-11-15', time: '21:30' })
    // midnight ET renders as 00, not 24
    expect(etParts('2026-11-16T05:00:00Z')).toEqual({ date: '2026-11-16', time: '00:00' })
  })

  it('files notes by ET calendar date, with no evening or weekend rollover', () => {
    expect(noteDay('2026-11-16T02:30:00Z')).toBe('2026-11-15') // Sun 21:30 EST stays Sunday
    expect(noteDay('2026-11-21T00:30:00Z')).toBe('2026-11-20') // Fri 19:30 EST stays Friday
    expect(noteDay('2026-07-05T22:00:00Z')).toBe('2026-07-05') // Sun 18:00 EDT
  })

  it('formats time in ET and day keys without zone drift', () => {
    expect(fmtNoteTime('2026-11-16T14:30:00Z')).toBe('9:30 AM')
    expect(fmtNoteTime('2026-11-16T02:30:00Z')).toBe('9:30 PM')
    expect(fmtDayKey('2026-11-16')).toBe('Mon, Nov 16, 2026')
  })

  it('agrees with etCalendarDate for "today"', () => {
    const now = new Date('2026-11-21T00:30:00Z')
    expect(noteDay(now.toISOString())).toBe(etCalendarDate(now))
  })
})
