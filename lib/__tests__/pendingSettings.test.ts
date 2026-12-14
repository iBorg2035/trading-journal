import { describe, it, expect } from 'vitest'
import { hasDueSettings } from '../pendingSettings'

describe('hasDueSettings', () => {
  const today = '2026-12-14'

  it('is false when nothing is scheduled', () => {
    expect(hasDueSettings([], today)).toBe(false)
    expect(hasDueSettings([{ pending_effective_date: null }, {}], today)).toBe(false)
  })

  it('is false while every scheduled change is still in the future', () => {
    expect(hasDueSettings([{ pending_effective_date: '2026-12-15' }], today)).toBe(false)
  })

  it('is true once any change takes effect today or earlier', () => {
    expect(hasDueSettings([{ pending_effective_date: today }], today)).toBe(true)
    expect(hasDueSettings([{ pending_effective_date: '2026-12-15' }, { pending_effective_date: '2026-11-30' }], today)).toBe(true)
  })
})
