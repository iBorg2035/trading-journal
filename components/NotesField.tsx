'use client'

import { useRef, useState, type CSSProperties } from 'react'
import { htmlToNotesText, tsvToNotesText, parseNotes } from '@/lib/notesTable'

interface Props {
  value: string
  onChange: (value: string) => void
  rows?: number
  placeholder?: string
  className?: string
  style?: CSSProperties
}

// Notes textarea that keeps pasted tables (from a web page or a spreadsheet) as
// rows and columns instead of run-together cells, and shows them formatted.
export default function NotesField({ value, onChange, rows = 3, placeholder, className, style }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [editing, setEditing] = useState(false)
  const segments = parseNotes(value)
  const showFormatted = !editing && segments.some(s => s.kind === 'table')

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const converted = htmlToNotesText(e.clipboardData.getData('text/html')) ?? tsvToNotesText(e.clipboardData.getData('text/plain'))
    if (converted === null) return // ordinary text: let the browser paste it
    e.preventDefault()
    const el = e.currentTarget
    const before = value.slice(0, el.selectionStart)
    const after = value.slice(el.selectionEnd)
    // Keep the table on its own lines so it parses back as a table.
    const lead = before && !before.endsWith('\n') ? '\n\n' : ''
    const trail = after && !after.startsWith('\n') ? '\n\n' : ''
    const next = before + lead + converted + trail + after
    onChange(next)
    const caret = (before + lead + converted).length
    requestAnimationFrame(() => { ref.current?.setSelectionRange(caret, caret) })
  }

  if (showFormatted) {
    return (
      <div onClick={() => { setEditing(true); requestAnimationFrame(() => ref.current?.focus()) }}
        className={`${className ?? ''} cursor-text space-y-3 whitespace-pre-wrap`} style={{ ...style, minHeight: `${rows * 1.5 + 1}rem` }}
        title="Click to edit">
        {segments.map((s, i) => s.kind === 'text' ? (
          <p key={i}>{s.text}</p>
        ) : (
          <div key={i} className="overflow-x-auto">
            <table className="text-sm border-collapse">
              <thead>
                <tr>{s.header.map((h, j) => (
                  <th key={j} className="px-3 py-1.5 text-left text-xs font-semibold" style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>{h}</th>
                ))}</tr>
              </thead>
              <tbody>
                {s.rows.map((r, k) => (
                  <tr key={k}>{s.header.map((_, j) => (
                    <td key={j} className="px-3 py-1.5 tabular-nums" style={{ borderBottom: '1px solid var(--border)' }}>{r[j] ?? ''}</td>
                  ))}</tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    )
  }

  return (
    <textarea ref={ref} value={value} onChange={e => onChange(e.target.value)} onPaste={handlePaste}
      onBlur={() => setEditing(false)}
      rows={segments.some(s => s.kind === 'table') ? Math.max(rows, value.split('\n').length + 1) : rows}
      placeholder={placeholder} className={className}
      style={segments.some(s => s.kind === 'table') ? { ...style, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 } : style} />
  )
}
