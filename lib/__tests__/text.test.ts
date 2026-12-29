import { describe, it, expect } from 'vitest'
import { parseCSV } from '@/lib/csv'
import { sessionFor } from '@/lib/sessions'
import { toMarkdownTable, parseNotes } from '@/lib/notesTable'

describe('parseCSV', () => {
  it('strips a UTF-8 BOM', () => {
    expect(parseCSV('﻿date,symbol\n2026-11-02,MNQ')).toEqual([['date', 'symbol'], ['2026-11-02', 'MNQ']])
  })
  it('handles quoted commas, newlines and escaped quotes', () => {
    expect(parseCSV('a,b\n"x, y","line1\nline2"\n"say ""hi""",z')).toEqual([
      ['a', 'b'], ['x, y', 'line1\nline2'], ['say "hi"', 'z'],
    ])
  })
  it('handles CRLF and skips blank lines', () => {
    expect(parseCSV('a,b\r\n1,2\r\n\r\n3,4\r\n')).toEqual([['a', 'b'], ['1', '2'], ['3', '4']])
  })
  it('keeps empty cells', () => {
    expect(parseCSV('a,,c')).toEqual([['a', '', 'c']])
  })
})

describe('sessionFor', () => {
  it.each([
    ['18:00', 'asia'], ['23:59', 'asia'], ['00:00', 'asia'], ['02:59:59', 'asia'],
    ['03:00', 'london'], ['06:59', 'london'],
    ['07:00', 'ny_pre'], ['09:29:59', 'ny_pre'],
    ['09:30', 'ny_am'], ['11:59', 'ny_am'],
    ['12:00', 'ny_lunch'], ['13:29', 'ny_lunch'],
    ['13:30', 'ny_pm'], ['17:59', 'ny_pm'],
  ])('%s -> %s', (time, session) => {
    expect(sessionFor(time, '2026-12-28')).toBe(session)
    expect(sessionFor(time, null)).toBe(session) // no date: the usual hours
  })
  it('returns empty for no time', () => {
    expect(sessionFor(null, '2026-12-28')).toBe('')
    expect(sessionFor('', '2026-12-28')).toBe('')
  })
})

describe('notesTable', () => {
  it('round-trips a table through Markdown, including pipes and ragged rows', () => {
    const md = toMarkdownTable([['Level', 'Price'], ['PDH', '21000|ish'], ['PDL']])
    const segs = parseNotes(`Before\n\n${md}\n\nAfter`)
    expect(segs).toEqual([
      { kind: 'text', text: 'Before' },
      { kind: 'table', header: ['Level', 'Price'], rows: [['PDH', '21000|ish'], ['PDL', '']] },
      { kind: 'text', text: 'After' },
    ])
  })
  it('leaves plain text alone', () => {
    expect(parseNotes('just | a note')).toEqual([{ kind: 'text', text: 'just | a note' }])
  })
})
