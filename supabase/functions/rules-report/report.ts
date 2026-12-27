// The rules check: twice a month, how well the trades kept to the Trading Plan and what
// that did to the results. Plain functions, so vitest can check them; index.ts saves and
// emails what they write. The rules and how they're checked are the site's own
// (lib/planRules), so a report never disagrees with the Trades page.
import { checkRules, describeRules, fmt12, type LimitsByAccount, type PlanRules, type RuleBreak, type RuleKey, type RuleTrade } from '../../../lib/planRules.ts'
import { combineSplitFills } from '../../../lib/splitFills.ts'
import { shiftDateISO, tradingDate } from '../../../lib/tradingDay.ts'
import { boldParts, parseReport, RULES_CHECK } from '../../../lib/reports.ts'

export interface LoggedTrade extends RuleTrade { id: string; account_id: string | null; symbol: string; side: string; created_at: string | null }
export interface Setup {
  rules: PlanRules
  limits: LimitsByAccount
  from: string | null // the trading day this plan started: the running total counts from here
}

// ---- Periods: the 1st to the 15th, and the 16th to the end of the month, by trading day ----

export interface Period { start: string; end: string }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthOf = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1]
const dayOf = (iso: string) => Number(iso.slice(8))

export function periodOf(day: string): Period {
  const month = day.slice(0, 8)
  if (dayOf(day) <= 15) return { start: `${month}01`, end: `${month}15` }
  const nextMonth = `${shiftDateISO(`${month}28`, 4).slice(0, 8)}01`
  return { start: `${month}16`, end: shiftDateISO(nextMonth, -1) }
}
export const periodBefore = (p: Period): Period => periodOf(shiftDateISO(p.start, -1))
export const periodName = (p: Period) => `${monthOf(p.start)} ${dayOf(p.start)}–${dayOf(p.end)}`
export const periodSlug = (p: Period) => `rules-${p.start}`
const longDay = (iso: string) => `${monthOf(iso)} ${dayOf(iso)}, ${iso.slice(0, 4)}`

// Where a moment falls: the last period that's over, and whether its report is still being
// brought up to date (trades can be logged days late) and may be emailed. The email waits
// for 5 PM in New York, when that day's trades have usually been logged.
export function schedule(now: Date): { period: Period; fresh: boolean; emailTime: boolean; today: string } {
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(p => [p.type, p.value]))
  const today = `${part.year}-${part.month}-${part.day}`
  const current = periodOf(tradingDate(today, `${part.hour}:00`))
  const day = dayOf(today) - dayOf(current.start)
  const fresh = today >= current.start && day < 5
  return { period: periodBefore(current), fresh, emailTime: fresh && Number(part.hour) >= 17, today }
}

// ---- What the trades did ----

type Trade = LoggedTrade & { net_pnl: number; day: string; breaks: RuleBreak[] }

// Known when a trade is opened. The other two (the max loss, flat by) depend on how it
// went: sorting trades by those would put every big loss on the "broke a rule" side and
// make the rules look good whatever they're worth.
const ENTRY: RuleKey[] = ['session', 'entry_window', 'skip_hours', 'trades_per_day', 'losses_in_row', 'daily_loss', 'contracts', 'reentry']
const wentInByTheRules = (t: Trade) => !t.breaks.some(b => ENTRY.includes(b.key))

// Every closed trade with what it broke. The rules apply to all of them, whatever day the
// plan says to check from: past periods are held against the plan as it is now.
function checked(rows: LoggedTrade[], { rules, limits }: Setup): Trade[] {
  const positions = combineSplitFills(rows).filter(t => t.net_pnl != null)
  const breaks = checkRules(positions, { ...rules, rules_from: null }, limits)
  return positions.map(t => ({ ...t, net_pnl: t.net_pnl as number, day: tradingDate(t.date, t.time), breaks: breaks.get(t) ?? [] }))
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))
}

const usd = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`
const signed = (n: number) => `${Math.round(n) > 0 ? '+' : Math.round(n) < 0 ? '−' : ''}${usd(n)}`
const net = (ts: Trade[]) => ts.reduce((sum, t) => sum + t.net_pnl, 0)
const won = (ts: Trade[]) => (ts.length ? `${Math.round(100 * ts.filter(t => t.net_pnl > 0).length / ts.length)}%` : '')
const count = (n: number, one = 'trade', many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
const madeOrLost = (n: number) => `${Math.round(n) < 0 ? 'lost' : 'made'} ${usd(n)}`
const table = (head: string[], rows: string[][]) => [head, head.map(() => '---'), ...rows].map(r => `| ${r.join(' | ')} |`).join('\n')

interface Broken { label: string; fix: string; trades: Trade[]; cost: number }

// The rules that were broken, the most expensive first. The hours rules are one rule here:
// a trade at 8 PM is outside the window and in a session that isn't traded.
function brokenRules(ts: Trade[], rules: PlanRules): Broken[] {
  const limit = rules.max_loss_per_trade ?? 0, by = rules.flat_by ? fmt12(rules.flat_by) : ''
  const kinds: [keys: RuleKey[], label: string, fix: string][] = [
    [['session', 'entry_window', 'skip_hours'], 'Outside your hours', 'only open trades inside your hours'],
    [['max_loss'], `Lost more than ${usd(limit)}`, `keep every loss to ${usd(limit)}`],
    [['trades_per_day'], `More than ${rules.max_trades_per_day} trades in a day`, `stop at ${rules.max_trades_per_day} trades a day`],
    [['losses_in_row'], `After ${rules.max_losses_in_row} losses in a row`, `stop after ${rules.max_losses_in_row} losses in a row`],
    [['reentry'], `Within ${rules.reentry_minutes} minutes of a loss`, `wait ${rules.reentry_minutes} minutes after a loss`],
    [['daily_loss'], 'After your daily loss limit', 'stop for the day at your daily loss limit'],
    [['contracts'], 'Over your max contracts', 'stay at or under your max contracts'],
    [['flat_by'], `Still open after ${by}`, `be out by ${by}`],
  ]
  return kinds.map(([keys, label, fix]) => {
    const trades = ts.filter(t => t.breaks.some(b => keys.includes(b.key)))
    // Past the limit, only the part past it is the broken rule's doing.
    return { label, fix, trades, cost: keys[0] === 'max_loss' ? -net(trades) - limit * trades.length : -net(trades) }
  }).filter(b => b.trades.length).sort((a, b) => b.cost - a.cost || b.trades.length - a.trades.length)
}

export interface RulesReport { slug: string; position: number; topic: string; title: string; summary: string; body: string }

export const ENOUGH = 100 // trades by the rules before their results say much
const HISTORY = 6         // periods in the last table

// One period's report, or null when it has no closed trades. `rows` is every trade, so the
// running total and the periods before it can be worked out too.
export function rulesReport(rows: LoggedTrade[], setup: Setup, period: Period): RulesReport | null {
  const { rules, limits, from } = setup
  const all = checked(rows, setup).filter(t => t.day <= period.end)
  const within = (p: Period) => all.filter(t => t.day >= p.start && t.day <= p.end)
  const ts = within(period)
  if (!ts.length) return null

  const kept = (list: Trade[]) => list.filter(t => !t.breaks.length).length
  const good = ts.filter(wentInByTheRules), bad = ts.filter(t => !wentInByTheRules(t))
  const broken = brokenRules(ts, rules), worst = broken[0]
  const parts: string[] = []

  const times = (b: Broken) => (b.trades.length === 1 ? 'once' : `${b.trades.length} times`)
  parts.push(!worst ? '**Nothing to fix.** You followed every rule on every trade.'
    : worst.cost > 0 ? `**Fix this first: ${worst.fix}.** You broke that rule ${times(worst)}, and it cost you ${usd(worst.cost)}.`
    : (b => `**No broken rule cost you money this time.** The one you broke most: ${b.fix} (${times(b)}).`)([...broken].sort((a, b) => b.trades.length - a.trades.length)[0]))

  parts.push('## Did the rules pay?', table(['', 'Trades', 'Won', 'Result'], [
    ['**Went in by the rules**', String(good.length), won(good), good.length ? signed(net(good)) : ''],
    ['**Broke a rule going in**', String(bad.length), won(bad), bad.length ? signed(net(bad)) : ''],
  ]), `This only looks at what you knew when you opened each trade, so a loss that got too big still counts in the first row.${
    good.length && bad.length && net(bad) > net(good) ? ` Breaking the rules paid better this time.${ts.length < ENOUGH ? ` ${count(ts.length)} is too few to judge a rule on.` : ''}` : ''}`)

  if (broken.length) {
    parts.push('## Rules you broke', table(['Rule', 'Trades', 'Cost'], broken.map(b => [b.label, String(b.trades.length), b.cost > 0 ? usd(b.cost) : `$0 (they made ${usd(b.cost)})`])),
      `The cost is what those trades lost in total${broken.some(b => b.trades.some(t => t.breaks.some(x => x.key === 'max_loss'))) && rules.max_loss_per_trade ? `, or for the ${usd(rules.max_loss_per_trade)} limit, only the part past it` : ''}. A trade that broke two rules counts under both.`)
  }

  const limit = rules.max_loss_per_trade
  if (limit) {
    const over = ts.filter(t => t.breaks.some(b => b.key === 'max_loss'))
    parts.push(`## Losses over ${usd(limit)}`, over.length ? table(['Date', 'Opened (ET)', 'Lost', 'Past the limit'], over.map(t =>
      [`${monthOf(t.date).slice(0, 3)} ${dayOf(t.date)}`, t.time ? fmt12(t.time) : '', usd(t.net_pnl), usd(-t.net_pnl - limit)])) : 'None. Every loss stayed inside your limit.')
  }

  if (from && period.end >= from) {
    const since = all.filter(t => t.day >= from && wentInByTheRules(t))
    parts.push('## Running total', since.length
      ? `Since you started this plan on ${longDay(from)}, ${count(since.length)} went in by the rules: ${won(since)} won, and together they ${madeOrLost(net(since))}. ${since.length < ENOUGH ? `Wait for about ${ENOUGH} before you change a rule.` : 'That’s enough to start judging the rules by their results.'}`
      : `This plan started on ${longDay(from)}. No trades have gone in by the rules since then.`)
  }

  const history: string[][] = []
  for (let p = period; history.length < HISTORY && all.length && p.end >= all[0].day; p = periodBefore(p)) {
    const list = within(p)
    if (!list.length) continue
    const by = list.filter(wentInByTheRules), not = list.filter(t => !wentInByTheRules(t))
    history.push([periodName(p), String(list.length), `${Math.round(100 * kept(list) / list.length)}%`, by.length ? signed(net(by)) : '', not.length ? signed(net(not)) : ''])
  }
  if (history.length > 1) parts.push('## Compared with before', table(['Period', 'Trades', 'Followed every rule', 'Went in by the rules', 'Broke a rule going in'], history))

  const timed = ts.filter(t => t.exit_time).length, last = ts[ts.length - 1]
  const notes = [
    `Checked against your plan as it is now: ${describeRules(rules, limits).join(', ')}.`,
    from && period.start < from ? `You started this plan on ${longDay(from)}, so ${period.end < from ? 'these trades came before it' : 'most of these trades came before it'}. This shows what it would have caught.` : '',
    rules.flat_by && timed < ts.length ? `${timed ? `Only ${timed} of the ${ts.length} trades have` : 'None of these trades has'} an exit time, so being out by ${fmt12(rules.flat_by)} ${timed ? 'was only checked on those' : 'couldn’t be checked'}.` : '',
    new Set(ts.map(t => t.account_id)).size > 1 ? 'A trade copied to several accounts counts once for each account.' : '',
    `The last trade counted was opened on ${longDay(last.date)}${last.time ? ` at ${fmt12(last.time)}` : ''}.`,
  ].filter(Boolean)
  parts.push('## What this looked at', notes.map(n => `- ${n}`).join('\n'))

  return {
    slug: periodSlug(period), topic: RULES_CHECK, title: `${periodName(period)}, ${period.start.slice(0, 4)}`,
    position: -Number(period.start.replaceAll('-', '')), // the newest comes first
    summary: `You followed every rule on ${kept(ts)} of ${count(ts.length)}. ${worst && worst.cost > 0 ? `Fix this first: ${worst.fix}.` : worst ? 'No broken rule cost you money.' : 'Nothing to fix.'}`,
    body: parts.join('\n\n'),
  }
}

// Every period with trades, up to and including `last`, oldest first.
export function periodsUpTo(rows: LoggedTrade[], last: Period): Period[] {
  const out = new Map<string, Period>()
  for (const t of rows) {
    const p = periodOf(tradingDate(t.date, t.time))
    if (t.net_pnl != null && p.start <= last.start) out.set(p.start, p)
  }
  return [...out.values()].sort((a, b) => a.start.localeCompare(b.start))
}

// ---- The email: the whole report, with a link to it ----

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const rich = (s: string) => boldParts(s).map(p => (p.bold ? `<strong>${esc(p.text)}</strong>` : esc(p.text))).join('')
const plain = (s: string) => boldParts(s).map(p => p.text).join('')

export function rulesEmail(r: RulesReport, appUrl: string): { subject: string; text: string; html: string } {
  const link = `${appUrl}/reports/${r.slug}`, blocks = parseReport(r.body)
  const cell = (right: boolean) => `padding:6px 12px 6px 0;border-bottom:1px solid #e5e5e5;text-align:${right ? 'right' : 'left'};vertical-align:top`
  const html = blocks.map(b => {
    if (b.kind === 'heading') return `<h2 style="margin:24px 0 8px;font-size:15px">${esc(b.text)}</h2>`
    if (b.kind === 'text') return `<p style="margin:0 0 12px">${rich(b.text)}</p>`
    if (b.kind === 'list') return `<ul style="margin:0 0 12px;padding-left:18px;color:#666;font-size:12px">${b.items.map(t => `<li style="margin:0 0 4px">${rich(t)}</li>`).join('')}</ul>`
    const row = (tag: string, cells: string[]) => `<tr>${cells.map((t, i) => `<${tag} style="${cell(b.numeric[i])}">${rich(t)}</${tag}>`).join('')}</tr>`
    return `<table style="border-collapse:collapse;margin:0 0 12px;font-size:13px">${row('th', b.head)}${b.rows.map(x => row('td', x)).join('')}</table>`
  }).join('\n')
  const text = blocks.map(b => b.kind === 'heading' ? b.text.toUpperCase() : b.kind === 'text' ? plain(b.text) : b.kind === 'list' ? b.items.map(t => `- ${plain(t)}`).join('\n')
    : b.rows.map(x => x.map((t, i) => (t && i ? `${plain(b.head[i])}: ${plain(t)}` : plain(t))).filter(Boolean).join(', ')).join('\n')).join('\n\n')
  return {
    subject: `Rules check, ${r.title}`,
    text: `${r.summary}\n\n${text}\n\nThis report in your journal: ${link}\nTo stop these emails: ${appUrl}/reports`,
    html: `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111;max-width:600px">
<p style="margin:0 0 12px;font-size:16px">${esc(r.summary)}</p>
${html}
<p style="margin:16px 0 0;color:#666;font-size:12px"><a href="${esc(link)}" style="color:#2563eb">See this report in your journal</a>. To stop these emails, use the switch on your <a href="${esc(appUrl)}/reports" style="color:#2563eb">Reports</a> tab.</p>
</div>`,
  }
}
