import { describe, it, expect } from 'vitest'
import { addDays, etToUtc, buildAlertInvite, buildAlertEmail, buildAlertsEmail, type Bar } from '@/supabase/functions/market-signals/signal'
import {
  SETUPS, SETUP_IDS, dayDetail, evaluateSetups, inScanWindow, rollWindow, setupLines, notFiredText, firstHourReady, alertBundle,
  type SetupOutcome, type SetupRow,
} from '@/supabase/functions/market-signals/setups'
import { setupStatuses, signalsSummary, toSignalRow } from '@/lib/marketSignals'
import findings from '@/lib/data/mnqFindings.json'

const sec = (d: Date) => Math.floor(d.getTime() / 1000)

interface Spec {
  on?: [number, number] // overnight low/high (18:00 the day before -> 9:29)
  open?: number
  fh?: [number, number] // first hour low/high (9:30-10:29)
  p1030?: number // close of the 10:29 bar
  rth?: [number, number] // 9:30-15:59 low/high
  close?: number
  until?: [number, number] // bars up to this ET time only (what Yahoo has so far)
  rthBars?: number // stop regular hours after this many minutes (short session)
}

// One CME trading day's minute bars (18:00 ET the day before -> 16:00 ET) from a spec.
function session(day: string, s: Spec = {}): Bar[] {
  const on = s.on ?? [19850, 20150], open = s.open ?? 20000, fh = s.fh ?? [19925, 20075]
  const p1030 = s.p1030 ?? 20000, rth = s.rth ?? [19800, 20200], close = s.close ?? 20000
  const start = sec(etToUtc(addDays(day, -1), 18, 0))
  const o930 = sec(etToUtc(day, 9, 30)), o1030 = sec(etToUtc(day, 10, 30)), c1600 = sec(etToUtc(day, 16, 0))
  const end = s.until ? sec(etToUtc(day, s.until[0], s.until[1])) : c1600
  const mid = (on[0] + on[1]) / 2
  const bars: Bar[] = []
  for (let t = start; t < Math.min(end, c1600); t += 60) {
    if (t < o930) bars.push(t === start ? [t, mid, on[1], on[0], mid, 1] : [t, mid, mid, mid, mid, 1])
    else {
      if (s.rthBars !== undefined && t >= o930 + 60 * s.rthBars) break
      if (t === o930) bars.push([t, open, fh[1], fh[0], open, 1])
      else if (t < o1030) bars.push([t, p1030, p1030, p1030, p1030, 1])
      else if (t === o1030) bars.push([t, p1030, rth[1], rth[0], close, 1])
      else bars.push([t, close, close, close, close, 1])
    }
  }
  return bars
}

function weekdaysBefore(day: string, n: number): string[] {
  const out: string[] = []
  let d = day
  while (out.length < n) {
    d = addDays(d, -1)
    const w = new Date(`${d}T12:00:00Z`).getUTCDay()
    if (w >= 1 && w <= 5) out.unshift(d)
  }
  return out
}

const DAY = '2026-12-09' // a Wednesday outside the contract-switch days
// 25 normal days (overnight 300, day 400, first hour 150), then `yesterday`.
function history(yesterday: Spec = {}) {
  const days = weekdaysBefore(DAY, 26)
  return days.map((d, i) => dayDetail(d, session(d, i === days.length - 1 ? yesterday : {})))
}
const at = (h: number, m: number) => etToUtc(DAY, h, m)
const run = (today: Spec, yesterday: Spec, now: Date) =>
  evaluateSetups(DAY, dayDetail(DAY, session(DAY, today)), history(yesterday), now)
const get = (outs: SetupOutcome[], id: string) => outs.find(o => o.id === id)!

describe('setups', () => {
  it('match the Findings numbers on the Stats tab', () => {
    for (const s of SETUPS) {
      const f = findings.findings.find(x => x.id === s.findingId)!
      expect(f.status).toBe(s.pick ? 'pick' : 'hit')
      expect(f.hit).toBe(s.hit)
      expect(f.live).toBe(true)
      expect([s.stats.recentPct, s.stats.recentN, s.stats.allPct, s.stats.allN, s.stats.basePct])
        .toEqual([f.recent.pct, f.recent.n, f.all.pct, f.all.n, f.all.basePct])
    }
    expect(SETUP_IDS).toHaveLength(10) // every hit but quiet lunch (known at 13:00), plus picks 1 and 2
  })

  it('decides yesterday-based setups at 5:00 and waits on the rest', () => {
    const outs = run({ until: [4, 50] }, { rth: [19675, 20325] }, at(5, 0)) // yesterday 650 = 1.625x
    expect(get(outs, 'big_day_smaller')).toMatchObject({ state: 'decided', triggered: true, value: 650, baseline: 400 })
    expect(get(outs, 'quiet_day_bigger')).toMatchObject({ state: 'decided', triggered: false })
    for (const id of ['overnight_took_high', 'quiet_overnight', 'open_outside_range', 'open_above_pdh', 'other_side_holds', 'quiet_first_hour', 'trend_from_open', 'gap_given_back']) {
      expect(get(outs, id).state).toBe('pending')
    }
    expect(outs.map(o => o.id)).toEqual(SETUP_IDS)
  })

  it('fires the quiet-day setup at 0.7x or less', () => {
    const outs = run({ until: [4, 50] }, { rth: [19875, 20125] }, at(5, 0)) // 250 = 0.625x
    expect(get(outs, 'quiet_day_bigger')).toMatchObject({ state: 'decided', triggered: true })
    expect(get(outs, 'big_day_smaller')).toMatchObject({ state: 'decided', triggered: false })
  })

  it('fires "overnight took the high" as soon as it happens, or rules it out at the open', () => {
    const early = run({ on: [19900, 20400], until: [4, 50] }, { rth: [19675, 20325] }, at(5, 0))
    expect(get(early, 'overnight_took_high')).toMatchObject({ state: 'decided', triggered: true, value: 20400, baseline: 20325 })
    const waiting = run({ on: [19900, 20300], until: [4, 50] }, { rth: [19675, 20325] }, at(5, 0))
    expect(get(waiting, 'overnight_took_high').state).toBe('pending')
    const open = run({ on: [19900, 20300], until: [9, 35] }, { rth: [19675, 20325] }, at(9, 45))
    expect(get(open, 'overnight_took_high')).toMatchObject({ state: 'decided', triggered: false })
  })

  it('decides the quiet overnight and the open at about 9:45', () => {
    const outs = run({ on: [19950, 20100], open: 20250, until: [9, 35] }, {}, at(9, 45)) // overnight 150 = 0.5x
    expect(get(outs, 'quiet_overnight')).toMatchObject({ state: 'decided', triggered: true, value: 150, baseline: 300 })
    expect(get(outs, 'open_outside_range')).toMatchObject({ state: 'decided', triggered: true, value: 20250, baseline: 20200 })
    expect(get(outs, 'open_outside_range')).toMatchObject({ detail: { side: 'above' } })
    const inside = run({ open: 20100, until: [9, 35] }, {}, at(9, 45))
    expect(get(inside, 'open_outside_range')).toMatchObject({ state: 'decided', triggered: false })
    const below = run({ open: 19700, fh: [19650, 19800], until: [9, 35] }, {}, at(9, 45))
    expect(get(below, 'open_outside_range')).toMatchObject({ triggered: true, baseline: 19800 })
    expect(get(outs, 'quiet_first_hour').state).toBe('pending')
  })

  it('decides "open above yesterday\'s high" from the open', () => {
    const above = run({ open: 20250, fh: [20225, 20300], until: [9, 35] }, {}, at(9, 45))
    expect(get(above, 'open_above_pdh')).toMatchObject({ state: 'decided', triggered: true, value: 20250, baseline: 20200 })
    for (const open of [20100, 20200, 19700]) {
      const outs = run({ open, fh: [Math.min(open, 19925), Math.max(open, 20075)], until: [9, 35] }, {}, at(9, 45))
      expect(get(outs, 'open_above_pdh')).toMatchObject({ state: 'decided', triggered: false })
    }
  })

  it('fires "the other side holds" on the first break of yesterday\'s high or low before 10:45', () => {
    // yesterday 19800-20200; the 9:30 bar's range is `fh`, the 10:30 bar's is `rth`
    const up = run({ fh: [19925, 20250], until: [9, 35] }, {}, at(9, 45))
    expect(get(up, 'other_side_holds')).toMatchObject({ state: 'decided', triggered: true, value: 20200, baseline: 19800 })
    expect(get(up, 'other_side_holds')).toMatchObject({ detail: { side: 'up', openedBeyond: 'no', breakAt: sec(at(9, 30)) } })
    const gap = run({ open: 20250, fh: [20225, 20300], until: [9, 35] }, {}, at(9, 45))
    expect(get(gap, 'other_side_holds')).toMatchObject({ triggered: true, detail: { side: 'up', openedBeyond: 'yes' } })
    const down = run({ fh: [19750, 20050], until: [9, 35] }, {}, at(9, 45))
    expect(get(down, 'other_side_holds')).toMatchObject({ triggered: true, value: 19800, baseline: 20200, detail: { side: 'down' } })
    const later = run({ rth: [19850, 20300], until: [10, 35] }, {}, at(10, 45))
    expect(get(later, 'other_side_holds')).toMatchObject({ triggered: true, detail: { side: 'up', breakAt: sec(at(10, 30)) } })
    const both = run({ fh: [19750, 20250], until: [9, 35] }, {}, at(9, 45)) // both in the first minute
    expect(get(both, 'other_side_holds')).toMatchObject({ state: 'decided', triggered: false, detail: { side: 'both' } })
  })

  it('waits for "the other side holds" until 10:45, then rules it out', () => {
    expect(get(run({ until: [9, 35] }, {}, at(9, 45)), 'other_side_holds').state).toBe('pending')
    expect(get(run({ until: [10, 50] }, {}, at(11, 0)), 'other_side_holds')).toMatchObject({ state: 'decided', triggered: false, detail: { side: 'none' } })
    expect(get(run({ until: [10, 42] }, {}, at(10, 45)), 'other_side_holds').state).toBe('pending')
    expect(get(run({ until: [10, 42] }, {}, at(11, 0)), 'other_side_holds').state).toBe('decided') // one missing bar tolerated
    // a break at 10:50 is after the cut
    const late = session(DAY, {}).map((b): Bar => (b[0] >= sec(at(10, 50)) ? [b[0], b[1], 20300, b[3], b[4], b[5]] : b))
    const outs = evaluateSetups(DAY, dayDetail(DAY, late), history(), at(11, 0))
    expect(get(outs, 'other_side_holds')).toMatchObject({ state: 'decided', triggered: false, detail: { side: 'none' } })
  })

  it('decides the first-hour setups at about 10:45', () => {
    const quiet = run({ fh: [19960, 20050], p1030: 20040, until: [10, 35] }, {}, at(10, 45)) // 90 = 0.6x
    expect(get(quiet, 'quiet_first_hour')).toMatchObject({ state: 'decided', triggered: true, value: 90, baseline: 150 })
    expect(get(quiet, 'trend_from_open')).toMatchObject({ state: 'decided', triggered: false, value: 40 })
    const trend = run({ fh: [19990, 20260], p1030: 19990 + 260, until: [10, 35] }, {}, at(10, 45))
    expect(get(trend, 'trend_from_open')).toMatchObject({ state: 'decided', triggered: true, value: 250, baseline: 400 })
    expect(get(trend, 'trend_from_open')).toMatchObject({ detail: { side: 'up' } })
    expect(get(trend, 'quiet_first_hour')).toMatchObject({ state: 'decided', triggered: false })
    const down = run({ fh: [19700, 20010], p1030: 19750, until: [10, 35] }, {}, at(10, 45))
    expect(get(down, 'trend_from_open')).toMatchObject({ triggered: true, value: -250 })
  })

  it('fires "gap given back" when a gap beyond yesterday\'s range is back across its close at 10:30', () => {
    // yesterday 19800-20200, close 20000
    const up = run({ open: 20250, fh: [19940, 20300], p1030: 19950, until: [10, 35] }, {}, at(10, 45))
    expect(get(up, 'gap_given_back')).toMatchObject({ state: 'decided', triggered: true, value: 19950, baseline: 20000 })
    expect(get(up, 'gap_given_back')).toMatchObject({ detail: { side: 'up', gap: 'given back', open: 20250, prevHigh: 20200 } })
    const held = run({ open: 20250, fh: [20100, 20300], p1030: 20150, until: [10, 35] }, {}, at(10, 45))
    expect(get(held, 'gap_given_back')).toMatchObject({ state: 'decided', triggered: false, detail: { side: 'up', gap: 'held' } })
    const down = run({ open: 19700, fh: [19650, 20060], p1030: 20050, until: [10, 35] }, {}, at(10, 45))
    expect(get(down, 'gap_given_back')).toMatchObject({ state: 'decided', triggered: true, detail: { side: 'down', gap: 'given back' } })
    const inside = run({ open: 20100, p1030: 19900, until: [10, 35] }, {}, at(10, 45))
    expect(get(inside, 'gap_given_back')).toMatchObject({ state: 'decided', triggered: false, detail: { side: 'inside', gap: 'none' } })
    expect(get(run({ open: 20250, until: [10, 0] }, {}, at(10, 15)), 'gap_given_back').state).toBe('pending')
    expect(get(run({ open: 20250, until: [10, 35] }, { rthBars: 210 }, at(10, 45)), 'gap_given_back').state).toBe('skipped')
  })

  it('tolerates a missing 10:29 bar only from 10:55', () => {
    const t = dayDetail(DAY, session(DAY, { until: [10, 27] }))
    expect(firstHourReady(t, DAY, at(10, 45))).toBe(false)
    expect(firstHourReady(t, DAY, at(11, 0))).toBe(true)
  })

  it('skips setups built on yesterday when it was short or is missing', () => {
    const short = run({ until: [4, 50] }, { rthBars: 210 }, at(5, 0))
    for (const id of ['big_day_smaller', 'quiet_day_bigger', 'overnight_took_high', 'open_outside_range', 'open_above_pdh', 'other_side_holds']) {
      expect(get(short, id)).toMatchObject({ state: 'skipped' })
      expect((get(short, id) as { reason: string }).reason).toContain('short session')
    }
    const old = evaluateSetups(DAY, dayDetail(DAY, session(DAY, { until: [4, 50] })), history().slice(0, 15), at(5, 0))
    expect((get(old, 'big_day_smaller') as { reason: string }).reason).toContain('missing')
  })

  it('runs every 15 minutes from 5:00 to 11:00 ET on weekdays, winter and summer', () => {
    expect(inScanWindow(etToUtc(DAY, 5, 0))).toBe(true)
    expect(inScanWindow(etToUtc(DAY, 4, 59))).toBe(false)
    expect(inScanWindow(etToUtc(DAY, 11, 0))).toBe(true)
    expect(inScanWindow(etToUtc(DAY, 11, 1))).toBe(false)
    expect(inScanWindow(etToUtc('2026-07-15', 5, 0))).toBe(true)
    expect(inScanWindow(etToUtc('2026-12-19', 9, 0))).toBe(false) // Saturday
  })
})

describe('setup wording', () => {
  const row = (signal: SetupRow['signal'], value: number, baseline: number, ratio: number, detail: SetupRow['detail'] = {}): SetupRow =>
    ({ trading_day: DAY, signal, value, baseline, ratio, detail })

  it('writes each alert with its numbers and track record', () => {
    const big = setupLines(row('big_day_smaller', 650, 400, 1.625))
    expect(big.headline).toContain('Huge day yesterday')
    expect(big.facts[0]).toContain('650 pts, 1.63× its 20-day average of 400 pts')
    expect(big.facts[1]).toContain('91% of the time (169 days since 2021), and 88% in the last 12 months')
    const open = setupLines(row('open_outside_range', 20250, 20200, 0.1, { side: 'below', prevClose: 20010 }))
    expect(open.headline).toContain('below yesterday\'s low')
    const trend = setupLines(row('trend_from_open', -250, 400, 0.625, { open: 20000, p1030: 19750 }))
    expect(trend.headline).toContain('250 pts down from the open')
    expect(trend.headline).toContain('stays below the open')
    const side = setupLines(row('other_side_holds', 19800, 20200, 1, { side: 'down', breakAt: sec(at(10, 5)), openedBeyond: 'no' }))
    expect(side.headline).toBe('MNQ took out yesterday\'s low: yesterday\'s high likely holds today')
    expect(side.facts[0]).toContain('below yesterday\'s low of 19,800 at 10:05 ET. Yesterday\'s high is 20,200, 400 pts away.')
    expect(side.facts[1]).toContain('89% of the time (1025 days since 2021)')
    const gap = setupLines(row('other_side_holds', 20200, 19800, 1, { side: 'up', breakAt: sec(at(9, 30)), openedBeyond: 'yes' }))
    expect(gap.facts[0]).toContain('above yesterday\'s high of 20,200 from the open')
    const pick = setupLines(row('open_above_pdh', 20250, 20200, 0.1))
    expect(pick.headline).toContain('opened above yesterday\'s high')
    expect(pick.facts[1]).toContain('71% of the time (308 days since 2021), and 74% in the last 12 months')
    expect(pick.facts[2]).toContain('under the journal\'s 75% bar')
    expect(notFiredText(row('other_side_holds', 0, 0, 0, { side: 'both' }))).toContain('both of yesterday\'s levels')
    // Monday 2026-12-21: opened 28,262.75 over Friday's high of 28,134, back under its 28,129.75 close by 10:30
    const back = setupLines(row('gap_given_back', 28045.75, 28129.75, 0.13,
      { side: 'up', gap: 'given back', open: 28262.75, p1030: 28045.75, prevHigh: 28134, prevLow: 27518.75, prevClose: 28129.75 }))
    expect(back.headline).toBe('MNQ gave back its gap up: the close is now more likely below yesterday\'s close')
    expect(back.facts[0]).toBe('9:30 open 28,262.75, above yesterday\'s high of 28,134. At 10:30 price was 28,045.75, back below yesterday\'s close of 28,129.75.')
    expect(back.facts[1]).toContain('65% of the time (69 days since 2021), and 56% in the last 12 months (9 days). When the gap is still there at 10:30 it\'s about 14%.')
    expect(back.facts[2]).toContain('Hit 5')
    expect(notFiredText(row('gap_given_back', 28300, 28129.75, 0.3, { side: 'up', gap: 'held' }))).toBe('the gap up held: 10:30 price 28,300 still above yesterday\'s close of 28,129.75')
    expect(notFiredText(row('gap_given_back', 0, 0, 0, { side: 'inside', gap: 'none', prevLow: 1, prevHigh: 2 }))).toContain('no gap to give back')
    for (const s of SETUPS) {
      const l = setupLines(row(s.id, 100, 200, 0.5, { side: 'above', open: 1, p1030: 2, prevClose: 3, prevLow: 0, prevHigh: 5 }))
      expect(l.headline.length).toBeGreaterThan(10)
      expect(l.facts.length).toBeGreaterThanOrEqual(2)
      expect(notFiredText(row(s.id, 100, 200, 0.5, { prevLow: 1, prevHigh: 2 })).length).toBeGreaterThan(10)
    }
  })

  it('builds the invite for the window the setup speaks to', () => {
    const r = row('quiet_first_hour', 90, 150, 0.6)
    const ics = buildAlertInvite({
      uid: 'quiet-first-hour', day: DAY, lines: setupLines(r), summary: 'MNQ: quiet first hour', start: [10, 30], end: [16, 0],
      organizer: 'alerts@agentmail.to', attendee: 'me@example.com', appUrl: 'https://example.com', now: new Date('2026-12-09T15:45:00Z'),
    })
    expect(ics).toContain('UID:quiet-first-hour-2026-12-09@trading-journal')
    expect(ics).toContain('DTSTART:20261209T153000Z')
    expect(ics).toContain('DTEND:20261209T210000Z')
  })
})

describe('one email per check', () => {
  const r = (signal: SetupRow['signal'], detail: SetupRow['detail'] = {}): SetupRow =>
    ({ trading_day: DAY, signal, value: 20250, baseline: 20200, ratio: 0.6, detail: { side: 'up', prevClose: 20010, ...detail } })

  it('puts every new signal in one email, named in the subject', () => {
    const fresh = [r('other_side_holds', { openedBeyond: 'yes' }), r('open_outside_range', { side: 'above' }), r('open_above_pdh')]
    const b = alertBundle(fresh, fresh)
    expect(b.names).toEqual(['Open outside', 'Open > PDH', 'Other side holds']) // in setup order
    const e = buildAlertsEmail(b.sections, b.names, DAY, 'https://j.example')
    expect(e.subject).toBe('MNQ: 3 signals: Open outside, Open > PDH, Other side holds (Wed, Dec 9)')
    expect(e.html.match(/<h3/g)).toHaveLength(3)
    expect(e.text.match(/How to use it:/g)).toHaveLength(3)
    for (const s of b.sections) expect(e.text).toContain(s.headline)
    expect(buildAlertsEmail(b.sections, b.names, DAY, 'x', true).subject.startsWith('[TEST] MNQ: 3 signals')).toBe(true)
  })

  it('writes a single signal\'s email as before', () => {
    const one = alertBundle([r('open_above_pdh')], [r('open_above_pdh')])
    expect(buildAlertsEmail(one.sections, one.names, DAY, 'x')).toEqual(buildAlertEmail(setupLines(r('open_above_pdh')), DAY, 'x'))
    expect(one.invite.summary).toBe('MNQ: Open above yesterday\'s high → close above it')
  })

  it('keeps one calendar event a day, listing everything so far, that each email updates', () => {
    const early = r('big_day_smaller'), later = r('quiet_first_hour')
    const b = alertBundle([later], [later, early])
    expect(b.sections.map(s => s.headline)).toEqual(['Quiet first hour on MNQ: a below-average day is likely'])
    expect(b.invite.summary).toBe('MNQ signals: Big day → smaller, Quiet 1st hour')
    expect([b.invite.start, b.invite.end]).toEqual([[9, 30], [16, 0]])
    expect(alertBundle([later], [later]).invite.start).toEqual([10, 30])
    const ics = buildAlertInvite({
      uid: 'market-signals', day: DAY, lines: b.invite.lines, summary: b.invite.summary, start: b.invite.start, end: b.invite.end,
      organizer: 'alerts@agentmail.to', attendee: 'me@example.com', appUrl: 'https://j.example', now: new Date('2026-12-09T15:45:00Z'), sequence: 1,
    })
    const lines = ics.split('\r\n')
    expect(lines).toContain('UID:market-signals-2026-12-09@trading-journal')
    expect(lines).toContain('SEQUENCE:1')
    for (const l of lines) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75)
    const unfolded = ics.replace(/\r\n /g, '')
    expect(unfolded).toContain('Huge day yesterday on MNQ: today is likely smaller')
    expect(unfolded).toContain('Quiet first hour on MNQ')
  })
})

describe('setup statuses (Stats and Settings)', () => {
  const now = new Date('2026-12-09T16:00:00Z') // 11:00 ET
  const rows = [
    toSignalRow({ trading_day: DAY, signal: 'big_day_smaller', triggered: true, value: 650, baseline: 400, ratio: 1.625, detail: { prevDay: '2026-12-08' }, created_at: '2026-12-09T10:00:04Z' }),
    toSignalRow({ trading_day: DAY, signal: 'quiet_overnight', triggered: false, value: 613, baseline: 583, ratio: 1.05, detail: {}, created_at: '2026-12-09T14:45:03Z' }),
  ]

  it('says what each setup did today', () => {
    const st = setupStatuses(rows, now)
    expect(st).toHaveLength(10)
    expect(st.find(s => s.id === 'big_day_smaller')).toMatchObject({ state: 'fired' })
    expect(st.find(s => s.id === 'big_day_smaller')!.text).toContain('Fired today at 5:00 AM ET')
    expect(st.find(s => s.id === 'quiet_overnight')!.text).toContain('not today (overnight 613 pts = 1.05× its average')
    expect(st.find(s => s.id === 'trend_from_open')).toMatchObject({ state: 'waiting' })
    expect(setupStatuses([], new Date('2026-12-09T19:00:00Z'))[0].state).toBe('none') // 14:00, nothing recorded
    expect(setupStatuses([], new Date('2026-12-19T15:00:00Z'))[0].text).toContain('weekends')
  })

  it('sums the morning up in one line', () => {
    expect(signalsSummary(rows, now)).toMatch(/^Fired today: Big day → smaller \(5:00 AM\)\. 2 of 10 decided so far\./)
    expect(signalsSummary([rows[1]], now)).toContain('Nothing has fired today; 1 of 10 decided')
    expect(signalsSummary([], new Date('2026-12-09T09:00:00Z'))).toContain('start at 5:00 ET') // 4:00 ET
    expect(signalsSummary([], new Date('2026-12-19T15:00:00Z'))).toContain('No checks on weekends')
  })
})

describe('contract switches', () => {
  const LEVELS = ['overnight_took_high', 'open_outside_range', 'open_above_pdh', 'other_side_holds', 'gap_given_back']
  const RANGES = ['big_day_smaller', 'quiet_day_bigger']
  const PAUSED = [...LEVELS, ...RANGES].sort()
  // The trading days of all 23 switches since June 2021 (data/MNQ_rolls.csv in the back-test project).
  const SWITCHES = ['2021-06-11', '2021-09-10', '2021-12-10', '2022-03-14', '2022-06-13', '2022-09-12', '2022-12-12', '2023-03-13',
    '2023-06-12', '2023-09-11', '2023-12-11', '2024-03-11', '2024-06-17', '2024-09-16', '2024-12-17', '2025-03-18', '2025-06-16',
    '2025-09-16', '2025-12-16', '2026-03-23', '2026-06-15', '2026-09-15', '2026-12-14']
  const evalOn = (day: string, now = etToUtc(day, 11, 0)) => {
    const days = weekdaysBefore(day, 26)
    return evaluateSetups(day, dayDetail(day, session(day)), days.map(d => dayDetail(d, session(d))), now)
  }

  it('covers every past switch, for seven weekdays a quarter', () => {
    for (const d of SWITCHES) expect(rollWindow(d), d).not.toBeNull()
    expect(rollWindow('2027-03-15')).toEqual({ from: '2027-03-12', to: '2027-03-22' })
    for (const d of ['2027-03-11', '2027-03-23', '2026-12-10', '2026-12-22', '2026-10-16']) expect(rollWindow(d), d).toBeNull()
  })

  it('pauses only the signals that use yesterday\'s levels or range, all morning', () => {
    for (const now of [etToUtc('2027-03-15', 5, 0), etToUtc('2027-03-15', 11, 0)]) {
      const outs = evalOn('2027-03-15', now)
      expect(outs.filter(o => o.state === 'skipped').map(o => o.id).sort()).toEqual(PAUSED)
      expect((get(outs, 'open_outside_range') as { reason: string }).reason).toContain('paused Mar 12 to Mar 22')
      for (const id of RANGES) expect((get(outs, id) as { reason: string }).reason).toContain('yesterday\'s range')
    }
    expect(evalOn('2027-03-15').filter(o => o.state === 'decided')).toHaveLength(3)
    expect(evalOn('2027-03-24').filter(o => o.state === 'decided')).toHaveLength(10)
  })

  it('says so on Stats and Settings', () => {
    const now = etToUtc('2027-03-15', 9, 50)
    const st = setupStatuses([], now)
    expect(st.filter(s => s.text.startsWith('Paused Mar 12 to Mar 22')).map(s => s.id).sort()).toEqual(PAUSED)
    expect(signalsSummary([], now)).toContain('7 are paused while MNQ switches contracts.')
    expect(signalsSummary([], etToUtc('2027-03-24', 9, 50))).not.toContain('paused')
  })
})
