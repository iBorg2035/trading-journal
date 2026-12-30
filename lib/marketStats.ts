// Market stats computed from Databento 1-minute data outside this app, by
// scripts/export_stats.py in the "back testing MNQ" project. Re-run that script to
// refresh lib/data/mnqOrbStats.json, then scripts/half-hour-range.mjs here for 9:30-10am;
// nothing here touches Supabase.
import data from './data/mnqOrbStats.json'

export type Shares = { onlyOne: number; both: number; neither: number; atLeastOne: number }
export type Dist = { mean: number; median: number; p25: number; p75: number }

// The high/low of an hour (or of 9:30–10am) treated as a range, with the hour after it.
export type RangeStats = {
  id: string
  label: string
  start: string
  end: string
  nextLabel: string
  nextEnd: string
  days: number
  first: string
  last: string
  orb: Shares & {
    counts: { highOnly: number; lowOnly: number; both: number; neither: number }
    onlyOneCI: [number, number]
    bothCI: [number, number]
  }
  cutoffs: (Shares & { time: string })[]
  firstBreak: { days: number; high: number; low: number; medianTime: string; within15: number; within30: number; within60: number }
  secondSide: { days: number; medianTime: string | null; afterOpen: number; after1300: number }
  hour: { avgPrice: number; net: Dist; range: Dist; orRange: Dist; upPct: number; signedMean: number; rangeRatio: number }
  extension: Dist & {
    days: number
    reach: { pts: number; pct: number }[]
    high: { days: number; mean: number }
    low: { days: number; mean: number }
    rangeMultiple: number
  }
  breakdown: {
    by: 'month' | 'year'
    rows: { label: string; days: number; onlyOne: number; both: number; neither: number; rangeAvg: number; netAvg: number; nextRangeAvg: number }[]
  }
}

export type PeriodStats = { id: string; label: string; start: string; end: string; ranges: RangeStats[] }

// A quoted stat checked against one range's result through 16:00.
export type Claim = { rangeId: string; value: number; text: string; measure: 'onlyOne' | 'both' }

export type MarketStats = {
  generatedAt: string
  instrument: string
  pointValue: number
  source: string
  definitions: { range: string; break: string; window: string; days: string }
  claims: Claim[]
  periods: PeriodStats[]
}

export const MNQ_STATS = data as MarketStats

// The cutoff whose share is nearest a quoted figure: shows which window a stat like
// "one side broke 81.6%" was most likely measured over.
export function closestCutoff(cutoffs: RangeStats['cutoffs'], value: number, measure: Claim['measure'] = 'onlyOne') {
  return cutoffs.reduce((best, c) => (Math.abs(c[measure] - value) < Math.abs(best[measure] - value) ? c : best))
}

// How a claim compares with the data: the measured share through 16:00, its 95%
// range, whether the claim falls inside it, and the cutoff that matches it best.
export function checkClaim(r: RangeStats, claim: Claim) {
  const ci = claim.measure === 'both' ? r.orb.bothCI : r.orb.onlyOneCI
  return { measured: r.orb[claim.measure], ci, holds: withinCI(ci, claim.value), near: closestCutoff(r.cutoffs, claim.value, claim.measure) }
}

// Shares counted only until the end of the hour after the range (e.g. 11:00 for 9–10).
export const byNextHour = (r: RangeStats) => r.cutoffs.find(c => c.time === r.nextEnd)

// Whether a quoted share falls inside the 95% range of the measured one.
export const withinCI = (ci: [number, number], value: number) => value >= ci[0] && value <= ci[1]

// "09:30" -> "9:30"
export const clock = (t: string) => t.replace(/^0/, '')
export const beforeOpen = (t: string) => t < '09:30'

export const pct = (n: number) => `${n.toFixed(1)}%`
export const pts = (n: number) => `${n.toFixed(1)} pts`
export const perContract = (points: number, pointValue: number) =>
  `$${Math.round(points * pointValue).toLocaleString('en-US')}`
