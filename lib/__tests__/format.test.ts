import { describe, it, expect } from 'vitest'
import { usd, signedUsd, negUsd, axisUsd, price, tradeTimes } from '@/lib/format'

describe('money format', () => {
  it('adds separators and keeps the sign first', () => {
    expect(usd(1596.84)).toBe('$1,596.84')
    expect(usd(-48000)).toBe('-$48,000.00')
    expect(signedUsd(1596.84)).toBe('+$1,596.84')
    expect(signedUsd(-2133.5)).toBe('-$2,133.50')
    expect(signedUsd(0)).toBe('+$0.00')
    expect(signedUsd(-0.004)).toBe('+$0.00')
  })
  it('shows costs as negative, but zero as zero', () => {
    expect(negUsd(160.16)).toBe('-$160.16')
    expect(negUsd(0)).toBe('$0.00')
  })
  it('formats axis ticks and prices', () => {
    expect(axisUsd(-1250)).toBe('-$1,250')
    expect(axisUsd(48000)).toBe('$48,000')
    expect(axisUsd(-0.2)).toBe('$0')
    expect(price(28136.5)).toBe('$28,136.50')
    expect(price(1.2345)).toBe('$1.2345')
  })
  it('shows a trade\'s start and end time', () => {
    expect(tradeTimes('04:30:00', '06:30:00')).toBe('04:30→06:30')
    expect(tradeTimes('04:30:00', null)).toBe('04:30')
    expect(tradeTimes(null, '06:30:00')).toBe('—')
  })
})
