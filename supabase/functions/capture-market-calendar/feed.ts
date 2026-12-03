// Pure parsing for the capture-market-calendar Edge Function. No Deno APIs, so the
// app's test suite covers it (lib/__tests__/marketCalendarFeed.test.ts).
//
// Sources (public, no key):
//   • ForexFactory's calendar export for the current week — every high-impact US
//     release, with its ET time. Covers one week; the function runs twice a day and
//     the table keeps what it has seen.
//   • The Fed's FOMC calendar page — meeting dates for this year (and next, once
//     the Fed posts them); the decision is at 2:00 PM ET on the meeting's last day.

export type FeedKind = 'FOMC' | 'CPI' | 'NFP' | 'OTHER'
export interface FeedEvent { date: string; time: string | null; kind: FeedKind; name: string }
// `from`–`to`: the dates the source covered; the sync replaces that source's rows there.
export interface FeedResult { events: FeedEvent[]; from: string; to: string }

export const FOREXFACTORY_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json'
export const FED_FOMC_URL = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'

const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

// An ISO timestamp → its US-Eastern date and HH:MM.
export function etDateTime(stamp: string): { date: string; time: string } | null {
  const d = new Date(stamp)
  if (!stamp || Number.isNaN(d.getTime())) return null
  const p = Object.fromEntries(ET.formatToParts(d).map(x => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` }
}

// A ForexFactory title → the journal's kind and display name. The jobs report and
// CPI come as several lines at the same minute (payrolls, unemployment rate, hourly
// earnings / CPI m/m, core, y/y); each collapses into one event.
export function classify(title: string): { kind: FeedKind; name: string } {
  const t = title.trim()
  // Anchored: "ADP Non-Farm Employment Change" (Wednesday's private payrolls) isn't NFP.
  if (/^non-?farm (employment change|payrolls)|^unemployment rate$|^average hourly earnings/i.test(t)) return { kind: 'NFP', name: 'Jobs report (NFP)' }
  if (/^(core )?cpi\b/i.test(t)) return { kind: 'CPI', name: 'CPI' }
  if (/^(federal funds rate|fomc statement|fomc press conference|fomc economic projections)$/i.test(t)) return { kind: 'FOMC', name: 'FOMC rate decision' }
  // "Core Retail Sales m/m" and "Retail Sales m/m" → one "Retail Sales".
  const name = t.replace(/\s+[mqy]\/[mqy]$/i, '').replace(/^core\s+/i, '').trim()
  return { kind: 'OTHER', name: name.slice(0, 120) || t.slice(0, 120) }
}

const byDateTime = (a: FeedEvent, b: FeedEvent) =>
  a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99') || a.name.localeCompare(b.name)

// ForexFactory's weekly JSON: [{ title, country, date, impact, forecast, previous }].
export function parseForexFactory(raw: unknown): FeedResult {
  if (!Array.isArray(raw)) throw new Error('ForexFactory feed is not a list')
  const rows = raw.filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
  const dates = rows.map(r => etDateTime(String(r.date ?? ''))?.date).filter((d): d is string => !!d).sort()
  if (dates.length === 0) throw new Error('ForexFactory feed has no dated events')

  const merged = new Map<string, FeedEvent>()
  for (const r of rows) {
    if (r.country !== 'USD' || r.impact !== 'High' || typeof r.title !== 'string') continue
    const at = etDateTime(String(r.date ?? ''))
    if (!at) continue
    const { kind, name } = classify(r.title)
    // No US release is at midnight: that's ForexFactory's "all day" / "tentative".
    const time = at.time === '00:00' ? null : at.time
    const key = kind === 'OTHER' ? `${at.date}|${name}` : `${at.date}|${kind}`
    const prev = merged.get(key)
    if (!prev || (time && (!prev.time || time < prev.time))) merged.set(key, { date: at.date, time, kind, name })
  }
  return { events: [...merged.values()].sort(byDateTime), from: dates[0], to: dates[dates.length - 1] }
}

const MONTH: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}
const monthNumber = (s: string) => MONTH[s.trim().slice(0, 3).toLowerCase()] ?? null
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
const pad = (n: number) => String(n).padStart(2, '0')

// The Fed's "Meeting calendars" page: a "<year> FOMC Meetings" panel per year, a row
// per meeting with a month cell ("March", "Apr/May") and a date cell ("17-18*",
// "30-1", "22 (notation vote)"). Notation votes and unscheduled meetings are skipped.
export function parseFomcCalendar(html: string): FeedResult {
  const heads = [...html.matchAll(/(\d{4}) FOMC Meetings/g)]
  const events: FeedEvent[] = []
  const years: number[] = []
  heads.forEach((h, i) => {
    const year = Number(h[1])
    const body = html.slice(h.index! + h[0].length, heads[i + 1]?.index ?? html.length)
    const rows = [...body.matchAll(/fomc-meeting__month[^>]*>([\s\S]*?)<\/div>\s*<div[^>]*fomc-meeting__date[^>]*>([\s\S]*?)<\/div>/g)]
    if (rows.length) years.push(year)
    for (const [, monthCell, dateCell] of rows) {
      const when = text(dateCell)
      if (/notation|unscheduled|cancel|conference call/i.test(when)) continue
      const days = /^(\d{1,2})(?:\s*-\s*(\d{1,2}))?/.exec(when.replace(/\*/g, ''))
      const months = text(monthCell).split('/').map(monthNumber)
      if (!days || months.some(m => m == null)) continue
      const first = Number(days[1]), last = days[2] ? Number(days[2]) : first
      // "Apr/May 30-1": the decision (last day) is in the second month.
      const month = last < first && months.length > 1 ? months[1]! : months[0]!
      const y = month < months[0]! ? year + 1 : year
      events.push({ date: `${y}-${pad(month)}-${pad(last)}`, time: '14:00', kind: 'FOMC', name: 'FOMC rate decision' })
    }
  })
  if (events.length === 0) throw new Error('No FOMC meetings found on the Fed calendar page')
  years.sort()
  return { events: events.sort(byDateTime), from: `${years[0]}-01-01`, to: `${years[years.length - 1]}-12-31` }
}
