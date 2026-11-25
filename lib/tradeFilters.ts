import { normaliseKey } from './breakdown'
import { hasMistakes, isReviewed, type ReviewFields } from './mistakes'

// Pure helpers for the Trades page's extra filters and column sorting.

export function splitTags(tags: string | null | undefined): string[] {
  return (tags ?? '').split(',').map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean)
}

// Distinct non-empty values for a filter dropdown, merged case/whitespace-insensitively
// (first spelling seen wins), sorted alphabetically.
export function distinctValues(values: (string | null | undefined)[]): string[] {
  const seen = new Map<string, string>()
  for (const v of values) {
    const key = normaliseKey(v)
    if (key && !seen.has(key)) seen.set(key, (v ?? '').trim().replace(/\s+/g, ' '))
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
}

export interface ExtraFilters {
  strategy: string  // '' = any; matched case/whitespace-insensitively
  tag: string       // '' = any; trade must carry this setup tag
  session: string   // '' = any; exact session value
  search: string    // '' = any; case-insensitive substring of notes/symbol/strategy/tags
  mistake?: string  // '' = any; ANY_MISTAKE / NO_MISTAKE, or one mistake key
  review?: '' | 'reviewed' | 'unreviewed'
  rating?: string   // '' = any; '1'–'5' exact stars, or NO_RATING
}

export const ANY_MISTAKE = '__any'
export const NO_MISTAKE = '__none'
export const NO_RATING = '__unrated'

type FilterableTrade = { strategy: string | null; setup_tags: string | null; session: string | null; notes: string | null; symbol: string; rating?: number | null } & ReviewFields

export function matchesExtraFilters(t: FilterableTrade, f: ExtraFilters): boolean {
  if (f.strategy && normaliseKey(t.strategy) !== normaliseKey(f.strategy)) return false
  if (f.tag) {
    const want = normaliseKey(f.tag)
    if (!splitTags(t.setup_tags).some(x => normaliseKey(x) === want)) return false
  }
  if (f.session && t.session !== f.session) return false
  if (f.mistake === ANY_MISTAKE) { if (!hasMistakes(t)) return false }
  else if (f.mistake === NO_MISTAKE) { if (hasMistakes(t)) return false }
  else if (f.mistake && !(t.mistakes ?? []).includes(f.mistake)) return false
  if (f.review === 'reviewed' && !isReviewed(t)) return false
  if (f.review === 'unreviewed' && isReviewed(t)) return false
  if (f.rating === NO_RATING) { if (t.rating != null) return false }
  else if (f.rating && t.rating !== Number(f.rating)) return false
  const q = f.search.trim().toLowerCase()
  if (q) {
    const hay = [t.notes, t.symbol, t.strategy, t.setup_tags].map(s => (s ?? '').toLowerCase())
    if (!hay.some(s => s.includes(q))) return false
  }
  return true
}

export type SortDir = 'asc' | 'desc'
export type SortValue = string | number | null | undefined

// Stable sort by a derived value. Nulls/undefined/'' always sort LAST, in either
// direction; strings compare case-insensitively, numbers numerically.
export function sortRows<T>(rows: T[], get: (r: T) => SortValue, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1
  const isEmpty = (v: SortValue) => v == null || v === '' || (typeof v === 'number' && Number.isNaN(v))
  return rows
    .map((r, i) => ({ r, i, v: get(r) }))
    .sort((a, b) => {
      const ea = isEmpty(a.v), eb = isEmpty(b.v)
      if (ea || eb) return ea === eb ? a.i - b.i : ea ? 1 : -1
      const c = typeof a.v === 'number' && typeof b.v === 'number'
        ? a.v - b.v
        : String(a.v).localeCompare(String(b.v), undefined, { sensitivity: 'base', numeric: true })
      return c !== 0 ? sign * c : a.i - b.i
    })
    .map(x => x.r)
}
