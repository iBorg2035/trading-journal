// Pasting a table into a notes field. Browsers put a copied web table on the
// clipboard as HTML (<table>), and spreadsheets as tab-separated text; a plain
// <textarea> paste flattens either one into run-together cells. These helpers turn
// the table into a Markdown table (plain text, so it saves in the existing notes
// column unchanged) and parse it back out to render a formatted grid.

type Rows = string[][]

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()

function tableRows(table: HTMLTableElement): Rows {
  return Array.from(table.rows)
    .map(tr => Array.from(tr.cells).map(td => clean(td.textContent ?? '')))
    .filter(r => r.some(c => c !== ''))
}

export function toMarkdownTable(rows: Rows): string {
  const width = Math.max(...rows.map(r => r.length))
  const norm = rows.map(r => Array.from({ length: width }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|')))
  const colW = Array.from({ length: width }, (_, i) => Math.max(3, ...norm.map(r => r[i].length)))
  const line = (r: string[]) => `| ${r.map((c, i) => c.padEnd(colW[i])).join(' | ')} |`
  return [line(norm[0]), `| ${colW.map(w => '-'.repeat(w)).join(' | ')} |`, ...norm.slice(1).map(line)].join('\n')
}

const BLOCK = new Set(['P', 'DIV', 'LI', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SECTION', 'ARTICLE', 'UL', 'OL'])

// HTML clipboard -> text with every <table> converted to Markdown. Returns null when
// the HTML has no table, so the browser's normal paste handles everything else.
export function htmlToNotesText(html: string): string | null {
  if (!/<table[\s>]/i.test(html)) return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const out: string[] = []
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) { out.push((node.textContent ?? '').replace(/\s+/g, ' ')); return }
    if (!(node instanceof HTMLElement)) return
    if (node.tagName === 'TABLE') {
      const rows = tableRows(node as HTMLTableElement)
      if (rows.length) out.push('\n\n' + toMarkdownTable(rows) + '\n\n')
      return
    }
    if (node.tagName === 'BR') { out.push('\n'); return }
    if (node.tagName === 'STYLE' || node.tagName === 'SCRIPT') return
    const block = BLOCK.has(node.tagName)
    if (block) out.push('\n')
    node.childNodes.forEach(walk)
    if (block) out.push('\n')
  }
  doc.body.childNodes.forEach(walk)
  return out.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

// Spreadsheet clipboard (Excel / Google Sheets / Numbers): tab-separated lines.
export function tsvToNotesText(text: string): string | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').filter(l => l.trim() !== '')
  if (lines.length < 2 || !lines.every(l => l.includes('\t'))) return null
  return toMarkdownTable(lines.map(l => l.split('\t').map(clean)))
}

const SEP = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/

function splitRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return inner.split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'))
}

// Notes text -> ordered segments of plain text and parsed tables, for display.
export type NotesSegment = { kind: 'text'; text: string } | { kind: 'table'; header: string[]; rows: Rows }

export function parseNotes(notes: string): NotesSegment[] {
  const lines = notes.split('\n')
  const segs: NotesSegment[] = []
  let text: string[] = []
  const flush = () => { if (text.join('').trim()) segs.push({ kind: 'text', text: text.join('\n').trim() }); text = [] }
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim().startsWith('|') && i + 1 < lines.length && SEP.test(lines[i + 1].trim())) {
      flush()
      const header = splitRow(lines[i])
      const rows: Rows = []
      i += 2
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(splitRow(lines[i++]))
      i--
      segs.push({ kind: 'table', header, rows })
    } else {
      text.push(lines[i])
    }
  }
  flush()
  return segs
}

export const hasTable = (notes: string) => parseNotes(notes).some(s => s.kind === 'table')
