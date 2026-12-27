import { describe, expect, it } from 'vitest'
import { periodBefore, periodName, periodOf, periodsUpTo, rulesEmail, rulesReport, schedule, type LoggedTrade, type Setup } from '@/supabase/functions/rules-report/report'
import { parsePlanRules } from '@/lib/planRules'
import { checkedOn, parseReport } from '@/lib/reports'

let id = 0
const tr = (date: string, time: string, net_pnl: number | null, extra: Partial<LoggedTrade> = {}): LoggedTrade => ({
  id: String(++id), date, time, exit_time: null, net_pnl, account_id: 'A', symbol: 'MNQ', side: 'long', created_at: `c${id}`, entry_qty: 2, exit_qty: 2, ...extra,
})
const setup = (over: Partial<Setup> = {}, rules: Record<string, unknown> = {}): Setup => ({
  rules: parsePlanRules({ max_loss_per_trade: 185, max_trades_per_day: 3, entry_start: '05:00', entry_end: '11:00', skip_start: '09:00', skip_end: '10:00', flat_by: '12:00', rules_from: '2030-01-20', ...rules }),
  limits: {}, from: null, ...over,
})
const january = periodOf('2030-01-20')
const tables = (body: string) => parseReport(body).flatMap(b => (b.kind === 'table' ? [[b.head, ...b.rows]] : []))
const report = (rows: LoggedTrade[], s = setup(), p = january) => rulesReport(rows, s, p)!

describe('half months', () => {
  it('run from the 1st to the 15th and the 16th to the last day', () => {
    expect(['2030-01-01', '2030-01-15', '2030-01-16', '2030-02-28', '2032-02-20', '2030-12-31'].map(d => periodOf(d)).map(p => `${p.start} ${p.end}`)).toEqual([
      '2030-01-01 2030-01-15', '2030-01-01 2030-01-15', '2030-01-16 2030-01-31', '2030-02-16 2030-02-28', '2032-02-16 2032-02-29', '2030-12-16 2030-12-31'])
    expect(periodBefore(periodOf('2030-01-03'))).toEqual({ start: '2029-12-16', end: '2029-12-31' })
    expect(periodName(january)).toBe('January 16–31')
  })

  it('are over at 6 PM in New York, when the next trading day starts', () => {
    const s = (iso: string) => { const x = schedule(new Date(iso)); return [x.period.start, x.fresh, x.emailTime, x.today] }
    expect(s('2027-01-01T21:59:00Z')).toEqual(['2026-12-16', true, false, '2027-01-01']) // 4:59 PM
    expect(s('2027-01-01T22:00:00Z')).toEqual(['2026-12-16', true, true, '2027-01-01'])
    expect(s('2027-07-16T21:00:00Z')).toEqual(['2027-07-01', true, true, '2027-07-16'])  // 5 PM in summer
    expect(s('2027-01-05T23:00:00Z')).toEqual(['2026-12-16', true, true, '2027-01-05'])
    expect(s('2027-01-06T23:00:00Z')).toEqual(['2026-12-16', false, false, '2027-01-06'])
    expect(s('2026-12-31T22:30:00Z')).toEqual(['2026-12-01', false, false, '2026-12-31']) // still that trading day
    expect(s('2026-12-31T23:30:00Z')).toEqual(['2026-12-16', false, false, '2026-12-31']) // over, but the 1st comes later
  })
})

describe('the report', () => {
  it('sorts trades by what was known going in, so a big loss still counts for the rules', () => {
    const r = report([tr('2030-01-21', '06:00:00', 100), tr('2030-01-22', '06:00:00', -485), tr('2030-01-22', '09:30:00', 200), tr('2030-01-23', '14:00:00', -50)])
    expect(tables(r.body)[0]).toEqual([['', 'Trades', 'Won', 'Result'], ['**Went in by the rules**', '2', '50%', '−$385'], ['**Broke a rule going in**', '2', '50%', '+$150']])
    expect(r.summary).toBe('You followed every rule on 1 of 4 trades. Fix this first: keep every loss to $185.')
    expect(r.body).toMatch(/^\*\*Fix this first: keep every loss to \$185\.\*\* You broke that rule once, and it cost you \$300\./)
    expect(r.body).toContain('Breaking the rules paid better this time. 4 trades is too few to judge a rule on.')
    expect(tables(r.body)[1]).toEqual([['Rule', 'Trades', 'Cost'], ['Lost more than $185', '1', '$300'], ['Outside your hours', '2', '$0 (they made $150)']])
    expect(tables(r.body)[2]).toEqual([['Date', 'Opened (ET)', 'Lost', 'Past the limit'], ['Jan 22', '6:00 AM', '$485', '$300']])
  })

  it('counts by trading day and joins split fills', () => {
    const same = { created_at: 'one import' }
    const rows = [tr('2030-01-15', '17:59:00', 10), tr('2030-01-15', '18:00:00', 10), tr('2030-01-21', '06:00:07', -100, same), tr('2030-01-21', '06:00:07', -100, same), tr('2030-01-31', '18:00:00', 10)]
    const r = report(rows)
    expect(r.summary).toMatch(/on 0 of 2 trades/)
    expect(tables(r.body)[2].slice(1)).toEqual([['Jan 21', '6:00 AM', '$200', '$15']])
    expect(periodsUpTo(rows, january).map(p => p.start)).toEqual(['2030-01-01', '2030-01-16'])
  })

  it('says so when nothing was broken, or nothing broken cost money', () => {
    const clean = report([tr('2030-01-21', '06:00:00', 100)])
    expect([clean.summary, clean.body.split('\n')[0]]).toEqual(['You followed every rule on 1 of 1 trade. Nothing to fix.', '**Nothing to fix.** You followed every rule on every trade.'])
    expect(clean.body).toContain('None. Every loss stayed inside your limit.')
    expect(clean.body).not.toContain('Rules you broke')
    const lucky = report([tr('2030-01-21', '09:10:00', 100), tr('2030-01-22', '20:00:00', 10)])
    expect(lucky.summary).toBe('You followed every rule on 0 of 2 trades. No broken rule cost you money.')
    expect(lucky.body).toContain('The one you broke most: only open trades inside your hours (2 times).')
  })

  it('keeps a running total from the day the plan started', () => {
    const rows = [tr('2030-01-10', '06:00:00', 500), tr('2030-01-22', '06:00:00', 100), tr('2030-01-23', '06:00:00', -40), tr('2030-01-24', '20:00:00', 900), tr('2030-02-04', '06:00:00', 70)]
    const total = (from: string | null, p = january) => /## Running total\n\n(.*)/.exec(report(rows, setup({ from }), p).body)?.[1]
    expect(total('2030-01-21')).toBe('Since you started this plan on January 21, 2030, 2 trades went in by the rules: 50% won, and together they made $60. Wait for about 100 before you change a rule.')
    expect(total('2030-01-21', periodOf('2030-02-04'))).toMatch(/3 trades went in by the rules: 67% won, and together they made \$130/)
    expect(total('2030-01-25')).toBe('This plan started on January 25, 2030. No trades have gone in by the rules since then.')
    expect([total('2030-02-01'), total(null)]).toEqual([undefined, undefined])
    const many = Array.from({ length: 100 }, (_, i) => tr('2030-01-21', '06:00:00', 1, { account_id: `a${i}` }))
    expect(report(many, setup({ from: '2030-01-21' })).body).toContain('That’s enough to start judging the rules by their results.')
  })

  it('compares with the periods before, newest first, without looking ahead', () => {
    const rows = ['2029-12-20', '2030-01-10', '2030-01-20', '2030-02-10'].map(d => tr(d, '06:00:00', 10))
    expect(tables(report(rows).body).at(-1)!.map(r => r.slice(0, 4))).toEqual([['Period', 'Trades', 'Followed every rule', 'Went in by the rules'],
      ['January 16–31', '1', '100%', '+$10'], ['January 1–15', '1', '100%', '+$10'], ['December 16–31', '1', '100%', '+$10']])
  })

  it('says what it couldn’t check', () => {
    const body = report([tr('2030-01-21', '10:30:00', 10, { exit_time: '12:30:00' }), tr('2030-01-22', '06:00:00', 10, { account_id: 'B' })], setup({ from: '2030-01-25' })).body
    expect(body).toContain('Only 1 of the 2 trades have an exit time, so being out by 12:00 PM was only checked on those.')
    expect(body).toContain('Still open after 12:00 PM | 1 |')
    expect(body).toContain('most of these trades came before it')
    expect(body).toContain('counts once for each account')
    expect(body).toContain('The last trade counted was opened on January 22, 2030 at 6:00 AM.')
  })

  it('has nothing to say about a period without closed trades', () => {
    expect(rulesReport([tr('2030-01-21', '06:00:00', null), tr('2030-01-10', '06:00:00', 5)], setup(), january)).toBeNull()
  })

  it('goes out whole by email, with a link and the way to stop it', () => {
    const r = report([tr('2030-01-21', '06:00:00', -485), tr('2030-01-22', '09:30:00', 1200)])
    const m = rulesEmail(r, 'https://journal.example.test')
    expect(m.subject).toBe('Rules check, January 16–31, 2030')
    for (const body of [m.text, m.html]) {
      for (const part of [r.summary, '−$485', '+$1,200', 'https://journal.example.test/reports/rules-2030-01-16', 'o stop these emails']) expect(body).toContain(part)
      expect(body).not.toMatch(/undefined|NaN|null|\*\*/)
    }
    expect(m.text).toContain('Went in by the rules, Trades: 1, Won: 0%, Result: −$485')
    expect(checkedOn({ topic: r.topic, tested_on: '2030-02-01' })).toBe('Checked Feb 1, 2030')
    expect(checkedOn({ topic: 'Setups', tested_on: '2030-02-01' })).toBe('Tested Feb 1, 2030')
  })
})
