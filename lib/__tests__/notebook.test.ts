import { describe, it, expect } from 'vitest'
import { etParts, noteTradingDay, fmtNoteTime, fmtDayKey } from '../notebook'

describe('notebook ET helpers', () => {
  it('reads the ET date and time, not UTC', () => {
    // 2026-11-16 02:30 UTC = 2026-11-15 21:30 EST
    expect(etParts('2026-11-16T02:30:00Z')).toEqual({ date: '2026-11-15', time: '21:30' })
    // midnight ET renders as 00, not 24
    expect(etParts('2026-11-16T05:00:00Z')).toEqual({ date: '2026-11-16', time: '00:00' })
  })

  it('groups evening notes with the next trading day (18:00 ET rollover)', () => {
    expect(noteTradingDay('2026-11-15T23:59:00Z')).toBe('2026-11-16') // Sun 18:59 EST -> Mon
    expect(noteTradingDay('2026-11-15T22:59:00Z')).toBe('2026-11-15') // Sun 17:59 EST
    expect(noteTradingDay('2026-07-05T22:00:00Z')).toBe('2026-07-06') // Sun 18:00 EDT -> Mon
  })

  it('formats time in ET and day keys without zone drift', () => {
    expect(fmtNoteTime('2026-11-16T14:30:00Z')).toBe('9:30 AM')
    expect(fmtDayKey('2026-11-16')).toBe('Mon, Nov 16, 2026')
  })
})
