// Reports tab: the write-ups in the `reports` table, and the formatting their text takes.
// The text itself is personal, so it lives in the database and never in this (public) code.

export interface ReportListItem { slug: string; topic: string; title: string; summary: string; tested_on: string }
export interface Report extends ReportListItem { body: string }

// The twice-a-month rules check (supabase/functions/rules-report) files its reports here.
export const RULES_CHECK = 'Rules check'

// Reports arrive in tab order; topics keep the order they first appear in.
export function byTopic<T extends { topic: string }>(reports: T[]): { topic: string; reports: T[] }[] {
  const groups = new Map<string, T[]>()
  for (const r of reports) groups.set(r.topic, [...(groups.get(r.topic) ?? []), r])
  return [...groups].map(([topic, items]) => ({ topic, reports: items }))
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function reportDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${MONTHS[m - 1]} ${d}, ${y}`
}

// "Tested Dec 5, 2026"; a rules check is about trades, so it's "Checked".
export const checkedOn = (r: Pick<ReportListItem, 'topic' | 'tested_on'>) => `${r.topic === RULES_CHECK ? 'Checked' : 'Tested'} ${reportDay(r.tested_on)}`

// Missing table (database update not run yet): PostgREST says "schema cache" / 42P01.
export const reportsTableMissing = (msg?: string | null) =>
  !!msg && /reports/.test(msg) && /schema cache|does not exist|42P01|PGRST205/i.test(msg)

// A small part of Markdown: "## " headings, paragraphs, "- " and "1. " lists, tables with
// a header row, and **bold**. Anything else shows as the plain text it is.
export type Block =
  | { kind: 'heading'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'table'; head: string[]; rows: string[][]; numeric: boolean[] }

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
const isRule = (line?: string) => !!line && /^\s*\|(\s*:?-+:?\s*\|)+\s*$/.test(line)
const BULLET = /^\s*- +/, NUMBER = /^\s*\d+\. +/
// A column of figures lines up on the right: every filled cell starts like a number.
const NUMERIC = /^(about )?[−+-]?\$?\d/i
const plain = (s: string) => s.replace(/\*\*/g, '')

export function parseReport(body: string): Block[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  const starts = (i: number) => /^## /.test(lines[i]) || BULLET.test(lines[i]) || NUMBER.test(lines[i]) || (lines[i].trim().startsWith('|') && isRule(lines[i + 1]))
  for (let i = 0; i < lines.length;) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    if (/^## /.test(line)) { out.push({ kind: 'heading', text: line.slice(3).trim() }); i++; continue }
    if (line.trim().startsWith('|') && isRule(lines[i + 1])) {
      const head = cells(line), rows: string[][] = []
      for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) {
        const row = cells(lines[i])
        rows.push(head.map((_, c) => row[c] ?? ''))
      }
      const numeric = head.map((_, c) => {
        const filled = rows.map(r => plain(r[c])).filter(Boolean)
        return c > 0 && filled.length > 0 && filled.every(v => NUMERIC.test(v) && v.length <= 22)
      })
      out.push({ kind: 'table', head, rows, numeric }); continue
    }
    const mark = BULLET.test(line) ? BULLET : NUMBER.test(line) ? NUMBER : null
    if (mark) {
      const items: string[] = []
      for (; i < lines.length && mark.test(lines[i]); i++) items.push(lines[i].replace(mark, '').trim())
      out.push({ kind: 'list', ordered: mark === NUMBER, items }); continue
    }
    const text = [line.trim()]
    for (i++; i < lines.length && lines[i].trim() && !starts(i); i++) text.push(lines[i].trim())
    out.push({ kind: 'text', text: text.join(' ') })
  }
  return out
}

// "a **b** c" -> pieces, bold or not. An unpaired ** stays as typed.
export function boldParts(text: string): { text: string; bold: boolean }[] {
  return text.split(/(\*\*[^*]+\*\*)/).filter(Boolean)
    .map(p => /^\*\*[^*]+\*\*$/.test(p) ? { text: p.slice(2, -2), bold: true } : { text: p, bold: false })
}
