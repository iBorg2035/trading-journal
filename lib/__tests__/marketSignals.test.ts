import { describe, it, expect } from 'vitest'
import {
  dayStats, baselines, evaluate, overnightReady, inMorningWindow, buildInvite, buildEmail, base64Utf8, etToUtc, addDays,
  QUIET_RATIO, FULL_ON_BARS, FULL_RTH_BARS, type Bar, type DayStats,
} from '@/supabase/functions/market-signals/signal'
import { toSignalRow, bannerSignals, bannerLines, signalSignature, etMinutesNow } from '@/lib/marketSignals'

const sec = (d: Date) => Math.floor(d.getTime() / 1000)

// Minute bars for one CME trading day (18:00 ET the day before -> 17:00 ET), with the
// overnight session spanning `on` points and regular hours spanning `rth` points.
function tradingDay(day: string, on: number, rth: number, opts: { skipOn?: number; skipRth?: number } = {}): Bar[] {
  const bars: Bar[] = []
  const start = sec(etToUtc(addDays(day, -1), 18, 0))
  const open = sec(etToUtc(day, 9, 30))
  const close = sec(etToUtc(day, 16, 0))
  const end = sec(etToUtc(day, 17, 0))
  let onSkipped = 0, rthSkipped = 0
  for (let t = start; t < end; t += 60) {
    const isOn = t < open, isRth = t >= open && t < close
    if (isOn && onSkipped < (opts.skipOn ?? 0)) { onSkipped++; continue }
    if (isRth && rthSkipped < (opts.skipRth ?? 0)) { rthSkipped++; continue }
    const span = isOn ? on : isRth ? rth : 1
    // the first bar of each session carries the full range; the rest sit inside it
    const first = isOn ? t === start + 60 * (opts.skipOn ?? 0) : isRth ? t === open + 60 * (opts.skipRth ?? 0) : false
    const mid = 20000
    bars.push(first ? [t, mid, mid + span / 2, mid - span / 2, mid, 1] : [t, mid, mid + 0.25, mid - 0.25, mid, 1])
  }
  return bars
}

// Weekdays before `day`, oldest first.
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

describe('dayStats', () => {
  it('splits the overnight session (18:00-9:29) from regular hours (9:30-15:59) and ignores 16:00-17:00', () => {
    const s = dayStats('2026-12-16', tradingDay('2026-12-16', 120, 300))
    expect(s.onBars).toBe(930)
    expect(s.rthBars).toBe(390)
    expect(s.onRange).toBe(120)
    expect(s.rthRange).toBe(300)
    expect(s.onLast).toBe(sec(etToUtc('2026-12-16', 9, 29)))
  })

  it('handles the Mondays after both DST changes (the session starts Sunday 18:00 local)', () => {
    for (const day of ['2026-03-09', '2026-11-02']) {
      const s = dayStats(day, tradingDay(day, 80, 250))
      expect([s.onBars, s.rthBars, s.onRange, s.rthRange]).toEqual([930, 390, 80, 250])
    }
  })
})

describe('baselines', () => {
  const day = '2026-12-16'
  const history = (n: number, f: (d: string, i: number) => DayStats) => weekdaysBefore(day, n).map(f)

  it('averages the last 20 days that had a session, counting only full ones', () => {
    const h = history(25, (d, i) => dayStats(d, tradingDay(d, i < 5 ? 999 : 100 + i, 300 + i)))
    const b = baselines(h)
    // the 5 oldest (999) fall outside the window; the window is days 5..24
    const ons = Array.from({ length: 20 }, (_, k) => 100 + 5 + k)
    expect(b.onAvg).toBeCloseTo(ons.reduce((a, x) => a + x, 0) / 20)
    expect(b.onDays).toBe(20)
    expect(b.rthDays).toBe(20)
  })

  it('leaves early closes and thin overnights out of the averages but inside the 20-day window', () => {
    const h = history(20, (d, i) => dayStats(d, tradingDay(d, 100, 300, {
      skipRth: i === 19 ? 390 - FULL_RTH_BARS + 1 : 0,   // the latest day is short
      skipOn: i === 18 ? 930 - FULL_ON_BARS + 1 : 0,     // the one before has a thin overnight
    })))
    const b = baselines(h)
    expect(b.rthDays).toBe(19)
    expect(b.onDays).toBe(18)
  })

  it('needs 15 full days', () => {
    expect(baselines(history(14, d => dayStats(d, tradingDay(d, 100, 300)))).onAvg).toBeNull()
    expect(baselines(history(15, d => dayStats(d, tradingDay(d, 100, 300)))).onAvg).toBe(100)
  })
})

describe('evaluate', () => {
  const day = '2026-12-16'
  const base = baselines(weekdaysBefore(day, 20).map(d => dayStats(d, tradingDay(d, 200, 400))))

  it('fires at 0.6x the overnight average or less', () => {
    const at = evaluate(dayStats(day, tradingDay(day, 200 * QUIET_RATIO, 0)), base)
    const above = evaluate(dayStats(day, tradingDay(day, 200 * QUIET_RATIO + 1, 0)), base)
    expect(at.ok && at.triggered).toBe(true)
    expect(above.ok && above.triggered).toBe(false)
    if (at.ok) {
      expect(at.ratio).toBeCloseTo(0.6)
      expect(at.rthAvg).toBe(400)
      expect(at.typicalRange).toBeCloseTo(296)
    }
  })

  it('refuses an incomplete overnight (holiday, missing data) and thin history', () => {
    const thin = evaluate(dayStats(day, tradingDay(day, 50, 0, { skipOn: 931 - FULL_ON_BARS })), base)
    expect(thin.ok).toBe(false)
    expect(evaluate(dayStats(day, tradingDay(day, 50, 0)), baselines([])).ok).toBe(false)
  })
})

describe('timing', () => {
  it('runs 9:40-10:30 ET on weekdays only, in winter and summer time', () => {
    const at = (iso: string) => inMorningWindow(new Date(iso))
    expect(at('2026-12-16T14:39:00Z')).toBe(false) // 9:39 EST
    expect(at('2026-12-16T14:40:00Z')).toBe(true)  // 9:40 EST
    expect(at('2026-12-16T15:30:00Z')).toBe(true)  // 10:30 EST
    expect(at('2026-12-16T15:31:00Z')).toBe(false)
    expect(at('2026-07-15T13:45:00Z')).toBe(true)  // 9:45 EDT
    expect(at('2026-12-19T14:45:00Z')).toBe(false) // Saturday
  })

  it('waits for the 9:29 bar, tolerating a missing last minute or so after 9:50', () => {
    const day = '2026-12-16'
    const upTo = (h: number, m: number) => dayStats(day, tradingDay(day, 100, 0).filter(b => b[0] <= sec(etToUtc(day, h, m))))
    expect(overnightReady(upTo(9, 29), day, new Date('2026-12-16T14:40:00Z'))).toBe(true)
    expect(overnightReady(upTo(9, 27), day, new Date('2026-12-16T14:45:00Z'))).toBe(false)
    expect(overnightReady(upTo(9, 27), day, new Date('2026-12-16T14:51:00Z'))).toBe(true)
    expect(overnightReady(upTo(9, 20), day, new Date('2026-12-16T15:20:00Z'))).toBe(false)
  })
})

const row = { trading_day: '2026-12-16', value: 182.25, baseline: 350.5, ratio: 0.52, detail: { rthAvg: 384, typicalRange: 284.16 } }

describe('alert email and calendar invite', () => {
  it('builds an RFC 5545 invite for the session in UTC, folded and escaped', () => {
    const ics = buildInvite({ row, organizer: 'alerts@agentmail.to', attendee: 'me@example.com', appUrl: 'https://j.example', now: new Date('2026-12-16T14:41:00Z') })
    const lines = ics.split('\r\n')
    expect(ics.endsWith('\r\n')).toBe(true)
    expect(ics).not.toMatch(/[^\r]\n/)
    for (const l of lines) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75)
    expect(lines).toContain('METHOD:REQUEST')
    expect(lines).toContain('DTSTART:20261216T143000Z') // 9:30 EST
    expect(lines).toContain('DTEND:20261216T210000Z')   // 16:00 EST
    expect(lines).toContain('UID:quiet-overnight-2026-12-16@trading-journal')
    expect(lines).toContain('ORGANIZER;CN=Trading Journal:mailto:alerts@agentmail.to')
    const unfolded = ics.replace(/\r\n /g, '')
    expect(unfolded).toContain('the 9:30–16:00 range stayed below its 20-day average 78% of the time (245 days since 2021)\\, and 83%')
  })

  it('writes the email with the numbers, and marks tests', () => {
    const e = buildEmail(row, 'https://j.example')
    expect(e.subject).toBe('Quiet overnight on MNQ: a smaller day is likely (Wed, Dec 16)')
    expect(e.text).toContain('was 182 pts, 0.52× its 20-day average of 351 pts')
    expect(e.text).toContain('roughly 284 pts')
    expect(e.html).toContain('href="https://j.example"')
    const t = buildEmail(row, 'https://j.example', true)
    expect(t.subject.startsWith('[TEST] ')).toBe(true)
  })

  it('base64-encodes UTF-8 (the invite has × and – in it)', () => {
    const s = 'range 0.52× – ok'
    expect(Buffer.from(base64Utf8(s), 'base64').toString('utf8')).toBe(s)
  })
})

describe('web banner', () => {
  it('reads numeric strings from Postgres', () => {
    const r = toSignalRow({ trading_day: '2026-12-16', triggered: true, value: '182.25', baseline: '350.5', ratio: '0.52', detail: { rthAvg: '384', typicalRange: 284.16 } })
    expect([r.value, r.baseline, r.ratio, r.detail.rthAvg]).toEqual([182.25, 350.5, 0.52, 384])
  })

  it('shows what fired, on the day itself, until 16:00 ET, in setup order', () => {
    const s = toSignalRow({ ...row, triggered: true })
    const big = toSignalRow({ ...row, signal: 'big_day_smaller', triggered: true })
    expect(s.signal).toBe('quiet_overnight') // rows from before the signal column mattered
    expect(bannerSignals([s], '2026-12-16', 9 * 60 + 41)).toEqual([s])
    expect(bannerSignals([s, big], '2026-12-16', 10 * 60).map(x => x.signal)).toEqual(['big_day_smaller', 'quiet_overnight'])
    expect(bannerSignals([s], '2026-12-16', 16 * 60)).toEqual([])
    expect(bannerSignals([s], '2026-12-17', 10 * 60)).toEqual([])
    expect(bannerSignals([{ ...s, triggered: false }], '2026-12-16', 10 * 60)).toEqual([])
    expect(bannerSignals([], '2026-12-16', 10 * 60)).toEqual([])
  })

  it('words the banner and signs it per day for dismissing', () => {
    const b = bannerLines(toSignalRow({ ...row, triggered: true }))
    expect(b.summary).toContain('182 pts, 0.52× its 20-day average')
    expect(b.summary).toContain('78% of the time (83% in the last 12 months)')
    expect(b.summary).toContain('about 284 pts, against a 384 pt average')
    const s = toSignalRow({ ...row, triggered: true })
    expect(signalSignature([s])).toBe('2026-12-16:quiet_overnight')
    // something else firing later that day changes the signature, so the banner comes back
    expect(signalSignature([s, toSignalRow({ ...row, signal: 'trend_from_open', triggered: true })]))
      .toBe('2026-12-16:quiet_overnight,trend_from_open')
    expect(signalSignature([])).toBe('')
  })

  it('reads the New York clock', () => {
    expect(etMinutesNow(new Date('2026-12-16T14:41:00Z'))).toBe(9 * 60 + 41)
    expect(etMinutesNow(new Date('2026-07-15T13:41:00Z'))).toBe(9 * 60 + 41)
  })
})
