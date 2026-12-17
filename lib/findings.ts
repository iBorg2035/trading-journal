// "Findings" on the Stats tab: every idea the MNQ stat hunt tested, hits and misses,
// with how often the outcome happened (last 12 months and all history) against a
// baseline. Data: lib/data/mnqFindings.json, written by scripts/export_findings.py in
// the back testing MNQ project (definitions in scripts/random_stats/findings.py there).

import data from './data/mnqFindings.json'

export interface FindingPeriod {
  pct: number // how often the outcome happened on setup days
  lo: number // 95% interval
  hi: number
  n: number // setup days
  basePct: number // the same outcome on the baseline days
  baseN: number
  z: number // how far apart, in standard errors
}

export interface Finding {
  id: string
  hit: number | null
  status: 'hit' | 'pick' | 'miss' // pick: asked for by the user, under the bar
  title: string
  setup: string
  outcome: string
  known: string // when you know the setup: 'Prior close', '9:30', '10:30', ...
  baseline: string
  use: string | null
  caveat: string | null
  reason: string | null
  live: boolean // checked by the journal every morning (market-signals)
  script: string | null
  found: string | null
  recent: FindingPeriod
  all: FindingPeriod
}

export interface FindingsData {
  generatedAt: string
  instrument: string
  source: string
  start: string
  end: string
  recentFrom: string
  bar: string
  findings: Finding[]
}

export const MNQ_FINDINGS = data as FindingsData

export type Basis = 'both' | 'recent' | 'all'
export type When = 'any' | 'before' | 'morning' | 'later'
export type FindingSort = 'win' | 'lift' | 'time'

// The win rate a filter compares: by default the weaker of the two periods, so "80%+"
// means 80%+ in both.
export function winPct(f: Finding, basis: Basis = 'both'): number {
  if (basis === 'recent') return f.recent.pct
  if (basis === 'all') return f.all.pct
  return Math.min(f.recent.pct, f.all.pct)
}

// Percentage points above the baseline, on the same basis.
export function lift(f: Finding, basis: Basis = 'both'): number {
  const r = f.recent.pct - f.recent.basePct
  const a = f.all.pct - f.all.basePct
  return basis === 'recent' ? r : basis === 'all' ? a : Math.min(r, a)
}

// Minutes after midnight ET when the setup is known (the start of a range such as
// '9:30–10:45'); 'Prior close' sorts first (-1).
export function knownMinutes(known: string): number {
  const m = /^(\d{1,2}):(\d{2})(?:–\d{1,2}:\d{2})?$/.exec(known)
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1
}

export function whenGroup(known: string): Exclude<When, 'any'> {
  const m = knownMinutes(known)
  if (m <= 9 * 60 + 30) return 'before'
  return m <= 10 * 60 + 30 ? 'morning' : 'later'
}

export const WHEN_LABEL: Record<When, string> = {
  any: 'Any time',
  before: 'By the open',
  morning: 'By 10:30',
  later: 'Midday on',
}

export const knownLabel = (known: string) => (known === 'Prior close' ? 'Known at yesterday\'s close'
  : known.includes('–') ? `Known between ${known.replace('–', ' and ')} ET` : `Known at ${known} ET`)

// hitsOnly keeps hits and picks (everything but misses).
export function filterFindings(list: Finding[], f: { minPct: number; basis: Basis; hitsOnly: boolean; when: When }): Finding[] {
  return list.filter(x =>
    (!f.hitsOnly || x.status !== 'miss') &&
    winPct(x, f.basis) >= f.minPct &&
    (f.when === 'any' || whenGroup(x.known) === f.when))
}

export function sortFindings(list: Finding[], sort: FindingSort, basis: Basis = 'both'): Finding[] {
  const rank = { hit: 0, pick: 1, miss: 2 }
  const hitsFirst = (a: Finding, b: Finding) => rank[a.status] - rank[b.status]
  const byWin = (a: Finding, b: Finding) => winPct(b, basis) - winPct(a, basis)
  const out = [...list]
  if (sort === 'win') out.sort((a, b) => byWin(a, b) || hitsFirst(a, b))
  else if (sort === 'lift') out.sort((a, b) => lift(b, basis) - lift(a, basis) || byWin(a, b))
  else out.sort((a, b) => knownMinutes(a.known) - knownMinutes(b.known) || hitsFirst(a, b) || byWin(a, b))
  return out
}
