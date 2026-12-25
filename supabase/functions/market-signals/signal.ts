// Pure logic for the market-signals Edge Function: no Deno or network APIs here, so
// vitest tests it directly (lib/__tests__/marketSignals.test.ts) and the web app
// imports the stat's numbers from here (lib/marketSignals.ts).
//
// Quiet overnight, found by the stat hunt in the "back testing MNQ" project
// (findings/random-stats.md, Hit 1; scripts/random_stats/02_quiet_overnight.py):
// when the overnight session (18:00 -> 9:29 ET) has a range of 0.6x its own 20-day
// average or less, the 9:30-16:00 range ended below ITS 20-day average 78% of the time
// (2021-05 .. 2026-12, 245 days) and 83% in the last 12 months (36 days), against
// about 52% on other days. The rules below mirror that script exactly: averages are
// over the 20 trading days before today, counting only full sessions, and need at
// least 15 of them.

export type Bar = [number, number, number, number, number, number] // [epoch s UTC, open, high, low, close, volume]

export const TZ = 'America/New_York'
export const QUIET_RATIO = 0.6
export const WINDOW_DAYS = 20
export const MIN_DAYS = 15
export const FULL_RTH_BARS = 380 // of 390 (9:30-16:00): drops early closes and days with holes
export const FULL_ON_BARS = 800 // of 930 (18:00-9:29)

// The backtest's numbers, shown in the banner and the email.
export const QUIET_STATS = {
  allPct: 78.0, allDays: 245, since: 2021,
  recentPct: 83.3, recentDays: 36,
  otherPct: 52,
  typicalRatio: 0.74, // median day range / 20-day average on quiet days
}

// ---- New York time (same helpers as capture-market-data) ----

// Offset of America/New_York from UTC at instant `d`, in milliseconds (e.g. -4h in EDT).
export function etOffsetMs(d: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(d).map(p => [p.type, p.value]),
  )
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second)
  return asUtc - d.getTime()
}

// Wall-clock time in New York -> the UTC instant.
export function etToUtc(ymd: string, hh: number, mm: number): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d, hh, mm)
  let utc = guess - etOffsetMs(new Date(guess))
  utc = guess - etOffsetMs(new Date(utc)) // second pass settles DST edges
  return new Date(utc)
}

export const etDate = (d: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d) // YYYY-MM-DD

export function etMinutes(d: Date): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
    .formatToParts(d).map(x => [x.type, x.value]))
  return +p.hour * 60 + +p.minute
}

export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

const isWeekday = (ymd: string) => { const w = new Date(`${ymd}T12:00:00Z`).getUTCDay(); return w >= 1 && w <= 5 }

// ---- The signal ----

export interface DayStats {
  day: string
  onRange: number | null // overnight 18:00 (day before) -> 9:29
  onBars: number
  onLast: number | null // epoch s of the last overnight bar
  rthRange: number | null // 9:30 -> 15:59
  rthBars: number
}

// Splits one CME trading day's bars (18:00 ET the day before -> 17:00 ET) into the
// overnight session and regular hours. Bars outside both (16:00-17:00) are ignored.
export function dayStats(day: string, bars: Bar[]): DayStats {
  const start = etToUtc(addDays(day, -1), 18, 0).getTime() / 1000
  const open = etToUtc(day, 9, 30).getTime() / 1000
  const close = etToUtc(day, 16, 0).getTime() / 1000
  let oh = -Infinity, ol = Infinity, on = 0, onLast: number | null = null
  let rh = -Infinity, rl = Infinity, rn = 0
  for (const [t, , h, l] of bars) {
    if (t >= start && t < open) {
      on++; if (h > oh) oh = h; if (l < ol) ol = l
      if (onLast === null || t > onLast) onLast = t
    } else if (t >= open && t < close) {
      rn++; if (h > rh) rh = h; if (l < rl) rl = l
    }
  }
  return { day, onRange: on ? oh - ol : null, onBars: on, onLast, rthRange: rn ? rh - rl : null, rthBars: rn }
}

export interface Baselines {
  onAvg: number | null // 20-day average overnight range
  rthAvg: number | null // 20-day average 9:30-16:00 range
  onDays: number
  rthDays: number
  from: string | null
  to: string | null
}

const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length

// `history`: trading days before today, any order. The window is the last 20 days that
// had regular-hours bars at all (as in the backtest); only full sessions are averaged.
export function baselines(history: DayStats[]): Baselines {
  const win = history.filter(d => d.rthBars > 0).sort((a, b) => a.day.localeCompare(b.day)).slice(-WINDOW_DAYS)
  const fullRth = win.filter(d => d.rthBars >= FULL_RTH_BARS)
  const rth = fullRth.map(d => d.rthRange as number)
  const on = fullRth.filter(d => d.onBars >= FULL_ON_BARS).map(d => d.onRange as number)
  return {
    onAvg: on.length >= MIN_DAYS ? mean(on) : null,
    rthAvg: rth.length >= MIN_DAYS ? mean(rth) : null,
    onDays: on.length,
    rthDays: rth.length,
    from: win[0]?.day ?? null,
    to: win[win.length - 1]?.day ?? null,
  }
}

export type Evaluation =
  | { ok: false; reason: string }
  | {
    ok: true
    triggered: boolean
    onRange: number
    onAvg: number
    ratio: number
    rthAvg: number
    typicalRange: number // what a quiet day usually reaches (QUIET_STATS.typicalRatio x rthAvg)
    onBars: number
  }

export function evaluate(today: DayStats, base: Baselines): Evaluation {
  if (base.onAvg === null || base.rthAvg === null) {
    return { ok: false, reason: `not enough full days in the last ${WINDOW_DAYS} (${base.onDays} overnight, ${base.rthDays} day sessions; need ${MIN_DAYS})` }
  }
  if (today.onRange === null || today.onBars < FULL_ON_BARS) {
    return { ok: false, reason: `overnight session incomplete (${today.onBars} of 930 minutes; holiday or missing data)` }
  }
  const ratio = today.onRange / base.onAvg
  return {
    ok: true,
    triggered: ratio <= QUIET_RATIO,
    onRange: today.onRange,
    onAvg: base.onAvg,
    ratio,
    rthAvg: base.rthAvg,
    typicalRange: QUIET_STATS.typicalRatio * base.rthAvg,
    onBars: today.onBars,
  }
}

// The morning check runs every 5 minutes from 9:40 to 10:30 ET on weekdays (Yahoo's
// bars are 10 minutes behind, so 9:29 shows up around 9:40).
export const WINDOW_START = 9 * 60 + 40
export const WINDOW_END = 10 * 60 + 30
export function inMorningWindow(now: Date): boolean {
  const m = etMinutes(now)
  return isWeekday(etDate(now)) && m >= WINDOW_START && m <= WINDOW_END
}

// Has the overnight session's last minute (9:29) arrived? After 9:50 a missing 9:29
// bar is tolerated if 9:25 or later is there, so one dropped bar can't stall the day.
export function overnightReady(today: DayStats, day: string, now: Date): boolean {
  if (today.onLast === null) return false
  const open = etToUtc(day, 9, 30).getTime() / 1000
  if (today.onLast >= open - 60) return true
  return etMinutes(now) >= 9 * 60 + 50 && today.onLast >= open - 5 * 60
}

// ---- Alert email + calendar invite ----

export interface SignalRow {
  trading_day: string
  value: number // overnight range
  baseline: number // its 20-day average
  ratio: number
  detail: { rthAvg?: number; typicalRange?: number }
}

const pts = (x: number) => `${Math.round(x).toLocaleString('en-US')} pts`
const pct = (x: number) => `${Math.round(x)}%`

export function dayLabel(ymd: string): string {
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

// The sentences shared by the email and the web banner.
export function quietLines(row: SignalRow): AlertLines {
  const s = QUIET_STATS
  const facts = [
    `The overnight range (18:00–9:29 ET) was ${pts(row.value)}, ${row.ratio.toFixed(2)}× its 20-day average of ${pts(row.baseline)}.`,
    `On days like this the 9:30–16:00 range stayed below its 20-day average ${pct(s.allPct)} of the time (${s.allDays} days since ${s.since}), and ${pct(s.recentPct)} in the last 12 months. On other days it's about ${s.otherPct}%.`,
  ]
  if (row.detail.rthAvg && row.detail.typicalRange) {
    facts.push(`20-day average day range: ${pts(row.detail.rthAvg)}. Quiet days typically reach about ${s.typicalRatio}× that, roughly ${pts(row.detail.typicalRange)}.`)
  }
  return {
    headline: 'Quiet overnight on MNQ: a smaller day is likely',
    facts,
    advice: 'Take profits sooner, keep targets inside a normal day, and be more doubtful about holding breakouts. It says nothing about direction.',
  }
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface AlertLines { headline: string; facts: string[]; advice: string }

// Something that goes above the signals in an email: the day's trade levels (planEmail.ts).
export interface EmailLead { title: string; text: string[]; html: string }

export function buildEmail(row: SignalRow, appUrl: string, test = false): { subject: string; text: string; html: string } {
  return buildAlertEmail(quietLines(row), row.trading_day, appUrl, test)
}

// Any setup's alert email (setups.ts writes the lines).
export function buildAlertEmail(lines: AlertLines, day: string, appUrl: string, test = false): { subject: string; text: string; html: string } {
  return buildAlertsEmail([lines], [], day, appUrl, test)
}

// One email for everything a check found. With one alert its headline is the subject;
// with several, the subject names them (`names`, e.g. the Calendar badges) and each
// gets its own section. A `lead` goes first, with or without signals after it.
export function buildAlertsEmail(sections: AlertLines[], names: string[], day: string, appUrl: string, test = false, lead: EmailLead | null = null): { subject: string; text: string; html: string } {
  const tag = test ? '[TEST] ' : ''
  const n = sections.length
  const many = n > 1 || (lead !== null && n > 0)
  const title = lead ? `${lead.title}${n ? ` and ${n} signal${n > 1 ? 's' : ''}` : ''}` : many ? `MNQ: ${n} signals` : sections[0].headline
  const subject = `${tag}${title}${many ? `: ${names.join(', ')}` : ''} (${dayLabel(day)})`
  const footer = test
    ? 'This is a test you sent from the journal\'s Settings. The numbers are from the last day a signal fired.'
    : 'You get this because signal emails are on in the journal\'s Settings.'
  const text = [
    `${tag}${title}, ${dayLabel(day)}`, '',
    ...(lead?.text ?? []),
    ...sections.flatMap((s, i) => [
      ...(i || lead ? ['---', ''] : []),
      ...(many ? [s.headline, ''] : []),
      ...s.facts.flatMap(f => [f, '']),
      `How to use it: ${s.advice}`, '',
    ]),
    `Open the journal: ${appUrl}`, '',
    footer,
  ].join('\n')
  const section = (s: AlertLines, i: number) => [
    i || lead ? '<div style="border-top:1px solid #ddd;margin:14px 0 12px"></div>' : '',
    many ? `<h3 style="font-size:15px;margin:0 0 8px">${esc(s.headline)}</h3>` : '',
    ...s.facts.map(f => `<p style="margin:0 0 10px">${esc(f)}</p>`),
    `<p style="margin:0 0 10px"><b>How to use it:</b> ${esc(s.advice)}</p>`,
  ].filter(Boolean).join('\n')
  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111;max-width:560px">
<h2 style="font-size:17px;margin:0 0 12px">${esc(tag + title)}, ${esc(dayLabel(day))}</h2>
${[...(lead ? [lead.html] : []), ...sections.map(section)].join('\n')}
<p style="margin:16px 0"><a href="${esc(appUrl)}" style="color:#2563eb">Open the journal</a></p>
<p style="margin:0;color:#666;font-size:12px">${esc(footer)}</p>
</div>`
  return { subject, text, html }
}

// RFC 5545 text: escape, then fold lines at 75 octets (ASCII-safe split; the text we
// put in is plain ASCII plus a few symbols, folded by characters as a close bound).
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
function fold(line: string): string {
  const out: string[] = []
  let rest = line
  while (new TextEncoder().encode(rest).length > 75) {
    let n = 74
    while (new TextEncoder().encode(rest.slice(0, n)).length > 74) n--
    out.push(rest.slice(0, n))
    rest = ' ' + rest.slice(n)
  }
  out.push(rest)
  return out.join('\r\n')
}
const icsUtc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

// A calendar invite for the session (9:30-16:00 ET), so the alert lands in the
// recipient's calendar. ORGANIZER is the sending inbox, as calendar apps expect.
export function buildInvite(opts: {
  row: SignalRow; organizer: string; attendee: string; appUrl: string; now: Date; test?: boolean
}): string {
  const { row, ...rest } = opts
  return buildAlertInvite({
    ...rest, uid: 'quiet-overnight', day: row.trading_day, lines: quietLines(row),
    summary: 'MNQ quiet overnight: smaller day likely', start: [9, 30], end: [16, 0],
  })
}

// A calendar invite from `start` to `end` (ET wall clock) on `day`, describing one alert
// or several. Sending it again with the same uid and day and a higher `sequence`
// updates the event in the recipient's calendar instead of adding another.
export function buildAlertInvite(opts: {
  uid: string; day: string; lines: AlertLines | AlertLines[]; summary: string; start: [number, number]; end: [number, number]
  organizer: string; attendee: string; appUrl: string; now: Date; test?: boolean; sequence?: number
}): string {
  const { uid, day, summary, start, end, organizer, attendee, appUrl, now, test } = opts
  const sections = Array.isArray(opts.lines) ? opts.lines : [opts.lines]
  const many = sections.length > 1
  const description = sections
    .map(s => [...(many ? [s.headline] : []), ...s.facts, `How to use it: ${s.advice}`].join('\n\n'))
    .join('\n\n---\n\n') + `\n\n${appUrl}`
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//trading-journal//market-signals//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:${uid}-${day}${test ? `-test-${now.getTime()}` : ''}@trading-journal`,
    `DTSTAMP:${icsUtc(now)}`,
    `DTSTART:${icsUtc(etToUtc(day, start[0], start[1]))}`,
    `DTEND:${icsUtc(etToUtc(day, end[0], end[1]))}`,
    `SUMMARY:${icsText(`${test ? '[TEST] ' : ''}${summary}`)}`,
    `DESCRIPTION:${icsText(description)}`,
    `URL:${appUrl}`,
    `ORGANIZER;CN=Trading Journal:mailto:${organizer}`,
    `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${attendee}`,
    'STATUS:CONFIRMED',
    'TRANSP:TRANSPARENT',
    `SEQUENCE:${opts.sequence ?? 0}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map(fold).join('\r\n') + '\r\n'
}

// Base64 of a UTF-8 string (AgentMail attachments are base64).
export function base64Utf8(s: string): string {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}
