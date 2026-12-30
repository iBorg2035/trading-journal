// Adds the 9:30-10am range to lib/data/mnqOrbStats.json, whose other ranges come from
// scripts/export_stats.py in the "back testing MNQ" project. Run it again after refreshing
// that file: it works from the journal's own price history (market_days).
//
//   1. Run QUERY below on the database and save the answer to a file, outside this project:
//      the prices behind it can't be published.
//   2. node scripts/half-hour-range.mjs <that file>
//
// It first works out the 9-10am range the same way and stops if its break shares differ from
// the ones already in the file.
import { readFileSync, writeFileSync } from 'node:fs'

// One line per day and range: the range's high and low, the minute each side first broke
// (-1: never), then the next hour's high and low, and how many bars there were.
export const QUERY = `
with b as materialized (
  select m.trading_day d, to_timestamp((x->>0)::bigint) at time zone 'America/New_York' at,
    (x->>2)::numeric h, (x->>3)::numeric l
  from market_days m, jsonb_array_elements(m.bars) x where m.symbol = 'MNQ'
), s as materialized (
  select *, (extract(hour from at) * 60 + extract(minute from at))::int m from b where at::date = d and at::time >= '09:00' and at::time < '16:00'
), r(id, a, e, n) as (values ('0930-1000', 570, 600, 660), ('0900', 540, 600, 660)),
g as materialized (select r.id, r.e, r.n, d, max(h) rh, min(l) rl, count(*) bars from r join s on m >= a and m < e group by 1, 2, 3, 4)
select g.id, g.d, rh, rl, coalesce(min(m) filter (where h > rh), -1) hm, coalesce(min(m) filter (where l < rl), -1) lm,
  max(h) filter (where m < n) nh, min(l) filter (where m < n) nl, bars, count(*) filter (where m < n) next_bars
from g join s on s.d = g.d and m >= e group by g.id, g.d, rh, rl, bars, e, n order by 1, 2`

const FILE = new URL('../lib/data/mnqOrbStats.json', import.meta.url)
const END = 600, NEXT = 660, CLOSE = 960 // 10:00, 11:00 and 16:00, in minutes
const CUTOFFS = [630, 660, 690, 720, 780, 840, 900, 960]

const mean = a => a.reduce((s, x) => s + x, 0) / a.length
const quantile = (a, p) => { const s = [...a].sort((x, y) => x - y), i = (s.length - 1) * p, f = Math.floor(i); return s[f] + (s[Math.min(f + 1, s.length - 1)] - s[f]) * (i - f) }
const round = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d
const pct = (k, n) => round(100 * k / n)
const clock = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`
const dist = a => ({ mean: round(mean(a)), median: round(quantile(a, .5)), p25: round(quantile(a, .25)), p75: round(quantile(a, .75)) })
const ci = (k, n) => { const p = k / n, e = 1.96 * Math.sqrt(p * (1 - p) / n); return [round(100 * (p - e)), round(100 * (p + e))] }

const high = (x, by = CLOSE) => x.hm >= 0 && x.hm < by, low = (x, by = CLOSE) => x.lm >= 0 && x.lm < by
function shares(days, by) {
  const both = days.filter(x => high(x, by) && low(x, by)).length, any = days.filter(x => high(x, by) || low(x, by)).length, n = days.length
  return { onlyOne: pct(any - both, n), both: pct(both, n), neither: pct(n - any, n), atLeastOne: pct(any, n) }
}

// `like`: the 9-10am range of the same period. The hour after it is the same 10-11am hour,
// so that hour's own numbers are copied from it.
function halfHour(days, like) {
  const n = days.length, size = x => x.rh - x.rl
  const both = days.filter(x => high(x) && low(x)), highOnly = days.filter(x => high(x) && !low(x)).length, lowOnly = days.filter(x => low(x) && !high(x)).length
  const broke = days.filter(x => high(x) || low(x)), first = x => Math.min(...[x.hm, x.lm].filter(m => m >= 0)), second = both.map(x => Math.max(x.hm, x.lm))
  const highFirst = pct(broke.filter(x => high(x) && x.hm === first(x)).length, broke.length), within = m => pct(broke.filter(x => first(x) < END + m).length, broke.length)
  const one = days.filter(x => high(x, NEXT) !== low(x, NEXT)), past = x => (high(x, NEXT) ? x.nh - x.rh : x.rl - x.nl), run = one.map(past)
  const side = list => ({ days: list.length, mean: round(mean(list.map(past))) })
  return {
    id: '0930-1000', label: '9:30–10am', start: '09:30', end: '10:00', nextLabel: like.nextLabel, nextEnd: like.nextEnd, days: n, first: days[0].d, last: days[n - 1].d,
    orb: { counts: { highOnly, lowOnly, both: both.length, neither: n - broke.length }, ...shares(days, CLOSE), onlyOneCI: ci(highOnly + lowOnly, n), bothCI: ci(both.length, n) },
    cutoffs: CUTOFFS.map(m => ({ time: clock(m), ...shares(days, m) })),
    firstBreak: { days: broke.length, high: highFirst, low: round(100 - highFirst), medianTime: clock(quantile(broke.map(first), .5)), within15: within(15), within30: within(30), within60: within(60) },
    secondSide: { days: both.length, medianTime: clock(quantile(second, .5)), afterOpen: 100, after1300: pct(second.filter(m => m >= 780).length, both.length) },
    hour: { ...like.hour, orRange: dist(days.map(size)), rangeRatio: round(quantile(days.map(x => (x.nh - x.nl) / size(x)), .5), 2) },
    extension: {
      days: one.length, ...dist(run), reach: [25, 50, 75, 100].map(pts => ({ pts, pct: pct(run.filter(v => v >= pts).length, run.length) })),
      high: side(one.filter(x => high(x, NEXT))), low: side(one.filter(x => low(x, NEXT))), rangeMultiple: round(quantile(one.map(x => past(x) / size(x)), .5), 2),
    },
    breakdown: {
      by: like.breakdown.by,
      rows: like.breakdown.rows.map(r => {
        const list = days.filter(x => x.d.startsWith(r.label)), { onlyOne, both, neither } = shares(list, CLOSE)
        return { ...r, days: list.length, onlyOne, both, neither, rangeAvg: round(mean(list.map(size))) }
      }),
    },
  }
}

const [, , answer] = process.argv
if (!answer) { console.log(QUERY); process.exit() }
const rows = JSON.parse(readFileSync(answer, 'utf8')).map(r => ({ ...r, ...Object.fromEntries(['rh', 'rl', 'hm', 'lm', 'nh', 'nl', 'bars', 'next_bars'].map(k => [k, Number(r[k])])) }))
const text = readFileSync(FILE, 'utf8'), stats = JSON.parse(text), added = []
if (text.includes('"0930-1000"')) throw new Error('9:30-10am is already in the file')
// The page's own days: the ones its other ranges were counted on.
const counted = new Set(JSON.parse(readFileSync(new URL('../lib/data/mnqOrbLive.json', import.meta.url), 'utf8')).days)
for (const p of stats.periods) {
  const of = id => rows.filter(r => r.id === id && counted.has(r.d) && r.d >= p.start && r.d <= p.end)
  const like = p.ranges.find(r => r.id === '0900'), hour = of('0900'), half = of('0930-1000')
  const wrong = like.cutoffs.filter(c => { const s = shares(hour, Number(c.time.slice(0, 2)) * 60 + Number(c.time.slice(3))); return s.onlyOne !== c.onlyOne || s.both !== c.both })
  if (hour.length !== like.days || half.length !== like.days || wrong.length) throw new Error(`${p.label}: the 9-10am range doesn't match (${hour.length} of ${like.days} days, ${wrong.length} shares off)`)
  if (half.some(x => x.bars !== 30 || x.next_bars !== 60)) throw new Error(`${p.label}: some days have missing bars`)
  added.push(JSON.stringify(halfHour(half, like), null, 2).replaceAll('–', '\\u2013').replace(/^/gm, '        '))
}
// Put in as text, before each period's 9:30-10:30am range, so the rest of the file stays as it is.
const parts = text.split(/^(?= {8}\{\n {10}"id": "0930",)/m)
if (parts.length !== added.length + 1) throw new Error('the file looks different than expected')
writeFileSync(FILE, parts.map((part, i) => (i ? `${added[i - 1]},\n${part}` : part)).join(''))
console.log('Added 9:30-10am to', stats.periods.map(p => p.label).join(' and '))
