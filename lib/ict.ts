// ICT study tab: short explanations of ICT concepts (in our own words) and the
// trader's own results for each. Pure, so it's tested without a database.
//
// Two kinds of concept:
//  - time-based (killzones, Silver Bullet hours): judged from every trade's entry
//    time, so they work without any tagging.
//  - setups (FVG, liquidity sweep, ...): judged from the words in a trade's setup
//    tags, strategy, playbook and edges. Only trades the trader tagged count.

import { summarize, normaliseKey, type Bucket, type BreakdownRow } from './breakdown'
import { inEntryWindow } from './planRules'

export interface IctTrade {
  date: string
  time: string | null           // entry time, ET wall clock (HH:MM[:SS])
  net_pnl: number | null
  setup_tags: string | null     // comma-separated
  strategy?: string | null
  playbook?: string | null
  edges?: string[] | null
}

export const ICT_SITE = 'https://www.theinnercircletraders.com/'

// Below this many trades a result is shown but marked too thin to judge
// (same bar as Analytics).
export const MIN_SAMPLE = 10

export interface TimeWindow { label: string; start: string; end: string } // ET, [start, end), may wrap midnight
export interface TimeConcept {
  id: string
  name: string
  about: string
  windows: TimeWindow[]
  note: string
}

export interface SetupConcept {
  id: string
  name: string
  about: string
  words: string[]   // shown to the trader: tag words that count
  match: RegExp
}

export const TIME_CONCEPTS: TimeConcept[] = [
  {
    id: 'killzones',
    name: 'Killzones',
    about: 'The hours when the big sessions open and price tends to move most. The idea is to take setups inside these windows and mostly sit out the slow hours between them.',
    windows: [
      { label: 'Asia (8 PM–12 AM)', start: '20:00', end: '00:00' },
      { label: 'London open (2–5 AM)', start: '02:00', end: '05:00' },
      { label: 'New York AM (7–10 AM)', start: '07:00', end: '10:00' },
      { label: 'London close (10 AM–12 PM)', start: '10:00', end: '12:00' },
      { label: 'New York PM (1:30–4 PM)', start: '13:30', end: '16:00' },
    ],
    note: 'Times are ET. Killzone hours differ a little between sources; these are common ones.',
  },
  {
    id: 'silver_bullet',
    name: 'Silver Bullet hours',
    about: 'Three one-hour windows in which to look for one clean entry: price takes out a nearby high or low, then leaves a fair value gap to enter on, aiming for the next pool of liquidity.',
    windows: [
      { label: '3–4 AM', start: '03:00', end: '04:00' },
      { label: '10–11 AM', start: '10:00', end: '11:00' },
      { label: '2–3 PM', start: '14:00', end: '15:00' },
    ],
    note: 'Times are ET. Counts every trade entered in these hours, whatever the setup.',
  },
]

export const SETUP_CONCEPTS: SetupConcept[] = [
  {
    id: 'fvg',
    name: 'Fair value gap (FVG)',
    about: 'A three-candle pattern where the middle candle moves so fast that the first and third candles’ wicks don’t overlap. The gap is a zone price often comes back to, and an entry in the direction of the move that made it.',
    words: ['fvg', 'fair value gap', 'imbalance', 'bisi', 'sibi'],
    match: /\bfvgs?\b|fair[\s-]*value[\s-]*gaps?|\bimbalances?\b|\bbisi\b|\bsibi\b/i,
  },
  {
    id: 'sweep',
    name: 'Liquidity sweep',
    about: 'Price pokes just past an obvious high or low — old highs/lows, equal highs/lows, a session’s high or low — where stop orders sit, then turns back. Buy-side liquidity rests above highs, sell-side below lows.',
    words: ['sweep', 'liquidity', 'stop hunt', 'raid', 'bsl', 'ssl', 'turtle soup'],
    match: /\bsweep|\bswept\b|stop[\s-]*hunt|\braid|\bliquidity\b|\bbsl\b|\bssl\b|turtle[\s-]*soup/i,
  },
  {
    id: 'mss',
    name: 'Market structure shift (MSS)',
    about: 'After a sweep, price breaks the last swing point the other way with a strong, fast move. It’s the sign that the short-term direction has turned.',
    words: ['mss', 'bos', 'choch', 'structure shift', 'break of structure'],
    match: /\bmss\b|\bbos\b|\bchoch\b|structure[\s-]*shift|break[\s-]*of[\s-]*structure|change[\s-]*of[\s-]*character/i,
  },
  {
    id: 'order_block',
    name: 'Order block',
    about: 'The last candle against the move before a strong push (the last down candle before a rally, or up candle before a drop). When price returns to it, it’s treated as a zone to enter from.',
    words: ['order block', 'ob'],
    match: /order[\s-]*blocks?|\bobs?\b/i,
  },
  {
    id: 'breaker',
    name: 'Breaker block',
    about: 'An order block that failed: price ran through it. When price comes back, the old zone is used from the other side.',
    words: ['breaker'],
    match: /\bbreakers?\b/i,
  },
  {
    id: 'ote',
    name: 'Optimal trade entry (OTE)',
    about: 'Entering on a pullback into roughly the 62%–79% retracement of the last swing, with about 70.5% as the sweet spot, so the stop sits close behind the swing.',
    words: ['ote', 'optimal trade entry'],
    match: /\bote\b|optimal[\s-]*trade[\s-]*entry/i,
  },
  {
    id: 'premium_discount',
    name: 'Premium and discount',
    about: 'Split a price range at its 50% level. Buy in the lower half (discount), sell in the upper half (premium) — not the other way round.',
    words: ['premium', 'discount', 'equilibrium'],
    match: /\bpremium\b|\bdiscount\b|equilibrium/i,
  },
  {
    id: 'smt',
    name: 'SMT divergence',
    about: 'Two markets that normally move together disagree — for example NQ makes a new low and ES doesn’t. It hints the move is running out of strength.',
    words: ['smt'],
    match: /\bsmt\b/i,
  },
  {
    id: 'po3',
    name: 'Power of three (AMD)',
    about: 'A day or session often builds a range (accumulation), fakes one way (manipulation, the “Judas swing”), then makes its real move the other way (distribution).',
    words: ['power of three', 'po3', 'amd', 'judas'],
    match: /power[\s-]*of[\s-]*(3|three)|\bpo3\b|\bamd\b|judas/i,
  },
]

// Every label a trade carries: each setup tag, its strategy, its playbook, its edges.
export function labelsOf(t: IctTrade): string[] {
  const out: string[] = []
  for (const tag of (t.setup_tags ?? '').split(',')) if (tag.trim()) out.push(tag.trim())
  for (const v of [t.strategy, t.playbook]) if (v && v.trim()) out.push(v.trim())
  for (const e of t.edges ?? []) if (e && e.trim()) out.push(e.trim())
  return out
}

const closed = <T extends IctTrade>(trades: T[]) => trades.filter(t => t.net_pnl != null)

export interface SetupResult {
  concept: SetupConcept
  stats: Bucket
  matched: string[]  // the trader's own labels that matched, first spelling seen
}

// One result per setup concept. A trade counts once per concept even if several of
// its labels match.
export function setupResults(trades: IctTrade[], concepts: SetupConcept[] = SETUP_CONCEPTS): SetupResult[] {
  const done = closed(trades)
  return concepts.map(concept => {
    const pnls: number[] = []
    const matched = new Map<string, string>()
    for (const t of done) {
      const hits = labelsOf(t).filter(l => concept.match.test(l))
      if (hits.length === 0) continue
      pnls.push(Number(t.net_pnl))
      for (const h of hits) if (!matched.has(normaliseKey(h))) matched.set(normaliseKey(h), h)
    }
    return { concept, stats: summarize(pnls), matched: [...matched.values()] }
  })
}

// Tags that no setup concept recognises (e.g. "10am reversal"), as table rows.
export function otherTagRows(trades: IctTrade[], concepts: SetupConcept[] = SETUP_CONCEPTS): BreakdownRow[] {
  const map = new Map<string, { label: string; pnls: number[] }>()
  for (const t of closed(trades)) {
    const seen = new Set<string>()
    for (const l of labelsOf(t)) {
      if (concepts.some(c => c.match.test(l))) continue
      const key = normaliseKey(l)
      if (seen.has(key)) continue
      seen.add(key)
      if (!map.has(key)) map.set(key, { label: l, pnls: [] })
      map.get(key)!.pnls.push(Number(t.net_pnl))
    }
  }
  return [...map.entries()]
    .map(([key, { label, pnls }]) => ({ key, label, ...summarize(pnls) }))
    .sort((a, b) => b.netPnl - a.netPnl)
}

export interface WindowTable {
  rows: BreakdownRow[]  // one per window in the order given, then "Outside these hours"
  untimed: number       // closed trades with no entry time (not counted)
}

export const OUTSIDE_LABEL = 'Outside these hours'

// Results by entry-time window. Windows may overlap (London close starts as New York
// AM ends at 10:00 — [start, end) keeps them apart), and a trade inside several
// windows counts in each.
export function windowTable(trades: IctTrade[], windows: TimeWindow[]): WindowTable {
  const done = closed(trades)
  const timed = done.filter(t => t.time)
  const per = windows.map(() => [] as number[])
  const outside: number[] = []
  for (const t of timed) {
    let hit = false
    windows.forEach((w, i) => {
      if (inEntryWindow(t.time!, w.start, w.end)) { per[i].push(Number(t.net_pnl)); hit = true }
    })
    if (!hit) outside.push(Number(t.net_pnl))
  }
  const rows: BreakdownRow[] = windows.map((w, i) => ({ key: w.label.toLowerCase(), label: w.label, ...summarize(per[i]) }))
  rows.push({ key: 'outside', label: OUTSIDE_LABEL, ...summarize(outside) })
  return { rows, untimed: done.length - timed.length }
}
