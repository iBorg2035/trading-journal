import { Fragment } from 'react'
import { boldParts, parseReport } from '@/lib/reports'

const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }

function Rich({ text }: { text: string }) {
  return boldParts(text).map((p, i) => p.bold ? <strong key={i} className="font-semibold">{p.text}</strong> : <Fragment key={i}>{p.text}</Fragment>)
}

// A report's text (lib/reports), as React elements: nothing in it is ever run as HTML.
export default function ReportBody({ body }: { body: string }) {
  return (
    <div className="space-y-4 text-sm leading-relaxed">
      {parseReport(body).map((b, i) => {
        if (b.kind === 'heading') return <h2 key={i} className="text-base font-semibold pt-4">{b.text}</h2>
        if (b.kind === 'text') return <p key={i} className="max-w-3xl"><Rich text={b.text} /></p>
        if (b.kind === 'list') {
          const List = b.ordered ? 'ol' : 'ul'
          return (
            <List key={i} className={`max-w-3xl space-y-2 pl-5 ${b.ordered ? 'list-decimal' : 'list-disc'}`}>
              {b.items.map((t, j) => <li key={j}><Rich text={t} /></li>)}
            </List>
          )
        }
        return (
          <div key={i} className="rounded-xl overflow-x-auto w-fit max-w-full" style={card}>
            <table className="text-sm">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                  {b.head.map((h, c) => (
                    <th key={c} scope="col" className={`px-4 py-2.5 text-xs font-medium align-bottom ${b.numeric[c] ? 'text-right' : 'text-left'}`} style={{ color: 'var(--text-muted)' }}><Rich text={h} /></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j} style={j ? { borderTop: '1px solid var(--border)' } : undefined}>
                    {r.map((t, c) => (
                      <td key={c} className={`px-4 py-2.5 align-top ${b.numeric[c] ? 'text-right tabular-nums whitespace-nowrap' : ''}`}><Rich text={t} /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      })}
    </div>
  )
}
