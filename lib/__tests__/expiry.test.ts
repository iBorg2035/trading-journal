import { describe, it, expect } from 'vitest'
import { daysUntil, expiryWarnings, expiryText } from '@/lib/expiry'

describe('daysUntil', () => {
  it('counts whole calendar days, across month ends and DST', () => {
    expect(daysUntil('2026-11-16', '2026-11-16')).toBe(0)
    expect(daysUntil('2026-11-23', '2026-11-16')).toBe(7)
    expect(daysUntil('2026-12-01', '2026-11-30')).toBe(1)
    expect(daysUntil('2026-11-02', '2026-10-31')).toBe(2) // spans the Nov 1 DST change
    expect(daysUntil('2026-11-14', '2026-11-16')).toBe(-2)
  })
})

describe('expiryWarnings', () => {
  const acc = (id: string, expires_on: string | null, status = 'active') => ({ id, name: id, status, expires_on })

  it('warns for active accounts expiring within 7 days or already past, soonest first', () => {
    const w = expiryWarnings([
      acc('in7', '2026-11-23'), acc('in8', '2026-11-24'), acc('past', '2026-11-10'),
      acc('today', '2026-11-16'), acc('none', null), acc('closed', '2026-11-17', 'closed'),
    ], '2026-11-16')
    expect(w.map(x => [x.id, x.daysLeft])).toEqual([['past', -6], ['today', 0], ['in7', 7]])
  })

  it('formats the banner text', () => {
    const base = { id: 'a', name: 'Eval 1', expiresOn: '2026-11-20' }
    expect(expiryText({ ...base, daysLeft: 1 })).toBe('Eval 1 expires in 1 day (2026-11-20).')
    expect(expiryText({ ...base, daysLeft: 4 })).toBe('Eval 1 expires in 4 days (2026-11-20).')
    expect(expiryText({ ...base, daysLeft: 0 })).toBe('Eval 1 expires today (2026-11-20).')
    expect(expiryText({ ...base, daysLeft: -1 })).toBe('Eval 1 expired 1 day ago (2026-11-20).')
  })
})
