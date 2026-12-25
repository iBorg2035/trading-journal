// The day's trade levels for the 9:45 ET email: the same rules and prices as the Dashboard's trade
// plan card (tradePlan.ts), sent before the big move's 10:30 entry. The feed is about 10 minutes
// behind, so the first check that has the 9:30 open is 9:45; 10:00 and 10:15 retry if it was late.
// Pure logic: no network or file access, so vitest tests it directly.

import { esc, etMinutes, etToUtc, type Bar, type EmailLead } from './signal.ts'
import { dayDetail } from './setups.ts'
import { dipLevels, moveLevels, planBase, RULES, runRules, usd, type PlanDay, type RuleId } from './tradePlan.ts'
import { moveRisk, overLimit, riskLabel, sizeOf, withSize, type Limits } from './planRisk.ts'

export const PLAN_SEND = 'trade_plan' // its name in signal_alert_sends and market_signal_runs
export const PLAN_FROM = 9 * 60 + 41, PLAN_LAST = 10 * 60 + 15, PLAN_UNTIL = 10 * 60 + 30
export const inPlanWindow = (now: Date) => { const m = etMinutes(now); return m >= PLAN_FROM && m < PLAN_UNTIL }

export type PlanLead =
  | { state: 'waiting'; reason: string } // the next check may have it
  | { state: 'none'; reason: string } // no email today
  | { state: 'ready'; lead: EmailLead }

const px = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dollars = (x: number) => `$${Math.round(x).toLocaleString('en-US')}`
const clock = (t: number) => { const m = etMinutes(new Date(t * 1000)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` }
const record = (id: RuleId, n: number) => {
  const r = RULES[id]
  return `Back test since 2021, ${withSize(n)} after costs: +${dollars(r.avgUsd * n)} a trade on average, won ${r.winPct}% of ${r.trades}, worst losing stretch ${dollars(r.worstDropUsd * n)}.`
}

interface Block { name: string; warning?: string | null; before: string[]; rows: [string, string][]; after: string[] }

// `bars`: today's so far (18:00 the evening before onward); `history`: the trading days before;
// `limits`: the reader's own.
export function planLead(day: string, history: PlanDay[], bars: Bar[], now: Date, limits: Limits): PlanLead {
  const base = planBase(day, history)
  if (base.off || base.normal === null || base.prevHigh === null) return { state: 'none', reason: base.off ?? 'no data' }
  const d = dayDetail(day, bars)
  const last = d.rthLast
  if (d.openT === null || d.open === null || last === null) {
    return { state: etMinutes(now) >= PLAN_LAST ? 'none' : 'waiting', reason: 'the feed doesn’t have the 9:30 open yet' }
  }
  if (d.openT > etToUtc(day, 9, 34).getTime() / 1000) return { state: 'none', reason: 'the feed is missing the 9:30 open' }

  const open = d.open, normal = base.normal
  const m = moveLevels(open, normal), risk = moveRisk(normal, open, limits)
  const blocks: Block[] = [{
    name: 'Big move by 10:30',
    warning: risk.warning,
    before: ['Look at the price at 10:30, not before. If it’s between the two entry levels, there’s no trade.'],
    rows: [
      ['Long at 10:30 if at or above', px(m.long)],
      ['Short at 10:30 if at or below', px(m.short)],
      ['Stop (the 9:30 open)', px(m.stop)],
      ['Get out by', '4:00pm, no target'],
      [riskLabel(limits), risk.risk],
    ],
    after: [...(risk.note ? [risk.note] : []), record('big_move', sizeOf(limits))],
  }]

  const dip = runRules(base, bars, false).high_dip
  const name = 'Dip under yesterday’s high'
  if (dip.state === 'armed') {
    const l = dipLevels(open, normal)
    blocks.push({
      name,
      warning: overLimit(l.entry, l.stop, limits),
      before: [`Check your chart first: this one usually triggers before 9:45. If price has already traded below ${px(l.entry)} or above ${px(base.prevHigh)} since 9:31, skip it. It hadn’t by ${clock(last)}.`],
      rows: [
        ['Buy limit, until 11:30', px(l.entry)],
        ['Stop', px(l.stop)],
        ['Target', px(l.target)],
        ['Cancel if it trades above', px(base.prevHigh)],
        ['Get out by', 'noon'],
        [riskLabel(limits), dollars(usd(l.entry - l.stop, sizeOf(limits)))],
      ],
      after: [record('high_dip', sizeOf(limits))],
    })
  } else {
    const why = 'fill' in dip ? `Too late: it already triggered at ${clock(dip.fill.entryT)}, at ${px(dip.fill.entry)}. Don’t chase it.`
      : dip.state === 'waiting' ? 'Not known yet: see the trade plan card.' : `No trade: ${dip.reason}.`
    blocks.push({ name, before: [why], rows: [], after: [] })
  }

  const intro = [
    `9:30 open: ${px(open)}. If your chart shows a different open, type yours into the trade plan card and use those levels.`,
    `A normal day is ${Math.round(normal).toLocaleString('en-US')} points right now. All times are ET.`,
  ]
  const end = 'Both trades have only a small edge in testing. This is a plan to check, not a reason to trade. The journal places no orders.'
  const text = [
    ...intro.flatMap(s => [s, '']),
    ...blocks.flatMap(b => [b.name.toUpperCase(), ...(b.warning ? [`WARNING: ${b.warning}`] : []), ...b.before, ...b.rows.map(([k, v]) => `  ${k}: ${v}`), ...b.after, '']),
    end, '',
  ]
  const p = (s: string, style = '') => `<p style="margin:0 0 10px;${style}">${esc(s)}</p>`
  const html = [
    ...intro.map(s => p(s)),
    ...blocks.map(b => [
      `<h3 style="font-size:15px;margin:16px 0 6px">${esc(b.name)}</h3>`,
      b.warning ? `<p style="margin:0 0 10px;padding:8px 10px;border-left:4px solid #b91c1c;background:#fef2f2;color:#7f1d1d"><b>Warning:</b> ${esc(b.warning)}</p>` : '',
      ...b.before.map(s => p(s)),
      b.rows.length ? `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 10px">${b.rows.map(([k, v]) =>
        `<tr><td style="padding:6px 0;border-top:1px solid #ddd;color:#555">${esc(k)}</td><td style="padding:6px 0;border-top:1px solid #ddd;text-align:right;font-weight:bold">${esc(v)}</td></tr>`).join('')}</table>` : '',
      ...b.after.map(s => p(s, 'color:#666;font-size:12px')),
    ].filter(Boolean).join('\n')),
    p(end),
  ].join('\n')
  return { state: 'ready', lead: { title: 'MNQ trade levels', text, html } }
}
