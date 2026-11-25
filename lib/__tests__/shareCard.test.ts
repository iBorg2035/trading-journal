import { describe, it, expect } from 'vitest'
import { shareCardModel, shareFileName } from '@/lib/shareCard'

const t = (date: string, time: string, net_pnl: number | null) => ({ date, time, net_pnl })
const trades = [
  t('2026-11-24', '10:00:00', -50),
  t('2026-11-23', '09:31:00', 300),
  t('2026-11-22', '19:00:00', 100), // Sunday evening: Monday's session, first in time
  t('2026-11-24', '11:00:00', null),
]

describe('shareCardModel', () => {
  it('shows net P&L and amounts by default', () => {
    const m = shareCardModel(trades, 'This week', false)
    expect(m.headline).toBe('+$350.00')
    expect(m.headlineTone).toBe('up')
    expect(m.curve).toEqual([100, 400, 350])
    expect(m.days).toEqual([400, -50])
    expect(m.cells.map(c => c.label)).toEqual(['Trades', 'Win rate', 'Profit factor', 'Green days', 'Avg win', 'Avg loss'])
    expect(m.cells.find(c => c.label === 'Avg loss')!.value).toBe('-$50.00')
    expect(m.cells.find(c => c.label === 'Green days')!.value).toBe('1 of 2')
  })

  it('hides every dollar amount when asked', () => {
    const m = shareCardModel(trades, 'This week', true)
    expect(m.headline).toBe('66.7% win rate')
    expect(m.sub).toBe('Green overall · amounts hidden')
    const text = [m.headline, m.sub, ...m.cells.map(c => `${c.label} ${c.value}`)].join(' ')
    expect(text).not.toContain('$')
  })

  it('names the file after the range', () => {
    expect(shareFileName('Nov 23 – Nov 27, 2026')).toBe('pnl-nov-23-nov-27-2026.png')
    expect(shareFileName('—')).toBe('pnl-summary.png')
  })
})
