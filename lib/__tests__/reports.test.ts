import { describe, expect, it } from 'vitest'
import { boldParts, byTopic, parseReport, reportDay, reportsTableMissing } from '@/lib/reports'

describe('parseReport', () => {
  it('reads headings, paragraphs and both kinds of list', () => {
    expect(parseReport('Intro one\nintro two\n\n## Head\n- a\n- **b** c\n\n1. first\n2. second\r\n\r\nEnd')).toEqual([
      { kind: 'text', text: 'Intro one intro two' },
      { kind: 'heading', text: 'Head' },
      { kind: 'list', ordered: false, items: ['a', '**b** c'] },
      { kind: 'list', ordered: true, items: ['first', 'second'] },
      { kind: 'text', text: 'End' },
    ])
  })
  it('reads a table straight after text, lines figures up on the right, and fills short rows', () => {
    expect(parseReport('Lead:\n| Time | Won | Total |\n|---|---|---|\n| **7am** | 66% | **+$4,247** |\n| 9:30 | 57% | −$108 |\n| Late |')).toEqual([
      { kind: 'text', text: 'Lead:' },
      { kind: 'table', head: ['Time', 'Won', 'Total'], numeric: [false, true, true], rows: [['**7am**', '66%', '**+$4,247**'], ['9:30', '57%', '−$108'], ['Late', '', '']] },
    ])
  })
  it('keeps a column with words in it on the left', () => {
    const [t] = parseReport('| a | b |\n|---|---|\n| x | 3 |\n| y | Nothing |')
    expect(t).toMatchObject({ numeric: [false, false] })
  })
  it('never loses text it does not know, and always finishes', () => {
    expect(parseReport('| not a table\n# one hash\n<b>hi</b>')).toEqual([{ kind: 'text', text: '| not a table # one hash <b>hi</b>' }])
    expect(parseReport('')).toEqual([])
  })
})

it('splits bold from plain, leaving an unpaired ** alone', () => {
  expect(boldParts('a **b** c')).toEqual([{ text: 'a ', bold: false }, { text: 'b', bold: true }, { text: ' c', bold: false }])
  expect(boldParts('2 ** 3')).toEqual([{ text: '2 ** 3', bold: false }])
})

it('groups by topic in the order they come', () => {
  expect(byTopic([{ topic: 'B', n: 1 }, { topic: 'A', n: 2 }, { topic: 'B', n: 3 }]).map(g => [g.topic, g.reports.map(r => r.n)])).toEqual([['B', [1, 3]], ['A', [2]]])
})

it('writes the date by hand and spots the missing table', () => {
  expect(reportDay('2026-12-05')).toBe('Dec 5, 2026')
  expect(reportsTableMissing("Could not find the table 'public.reports' in the schema cache")).toBe(true)
  expect(reportsTableMissing('fetch failed')).toBe(false)
})
