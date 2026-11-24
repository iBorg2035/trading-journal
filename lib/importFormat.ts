// Pure helpers for the CSV importer (components/ImportModal).

import { FUTURES_POINT_VALUES } from './risk'

const etFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

// A timestamp that carries its own zone ("2026-11-18T12:40:01.311000+00:00",
// "…Z", "…-05:00") → the ET calendar date and wall time the journal stores.
// Returns null for zone-less values, which are taken as already in ET.
export function zonedToET(raw: string): { date: string; time: string } | null {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})$/i.exec(raw.trim())
  if (!m) return null
  // Date.parse wants at most milliseconds and a colon in the offset.
  const frac = m[3] ? m[3].slice(0, 4) : ''
  const zone = m[4].toUpperCase() === 'Z' ? 'Z' : m[4].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')
  const ms = Date.parse(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}${frac}${zone}`)
  if (!Number.isFinite(ms)) return null
  const p = Object.fromEntries(etFmt.formatToParts(new Date(ms)).map(x => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${String(Number(p.hour) % 24).padStart(2, '0')}:${p.minute}:${p.second}` }
}

// "MNQZ6" / "/MNQ" / "mnqz26" → "MNQ" when the root is a known futures contract, so
// imported trades match the journal's symbols (and its duplicate check). Anything
// unrecognised is returned upper-cased, unchanged.
export function futuresRoot(symbol: string): string {
  const s = symbol.trim().toUpperCase().replace(/^\//, '')
  if (FUTURES_POINT_VALUES[s]) return s
  const root = s.replace(/[FGHJKMNQUVXZ]\d{1,2}$/, '')
  return root !== s && FUTURES_POINT_VALUES[root] ? root : s
}

// SyncFutures' Trading Journal export ("Trading Date, Symbol, Direction, Outcome,
// Entry Time, …"). It has no account column: it holds whichever account was selected
// in SyncFutures when exported.
export function isSyncFuturesExport(headers: string[]): boolean {
  const h = headers.map(x => x.trim().toLowerCase())
  return ['trading date', 'direction', 'outcome', 'entry time', 'duration (s)'].every(k => h.includes(k))
}
