'use client'

import { useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import BreakdownTable from '@/components/BreakdownTable'
import { signedUsd } from '@/lib/format'
import {
  ICT_SITE, MIN_SAMPLE, TIME_CONCEPTS,
  otherTagRows, setupResults, windowTable, type IctTrade,
} from '@/lib/ict'

const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }

type Source = 'live' | 'backtest'

export default function IctClient({ trades, backtests }: { trades: IctTrade[]; backtests: IctTrade[] }) {
  const [source, setSource] = useState<Source>('live')
  const list = source === 'live' ? trades : backtests
  const what = source === 'live' ? 'trades' : 'backtests'

  const windows = useMemo(() => TIME_CONCEPTS.map(c => ({ concept: c, table: windowTable(list, c.windows) })), [list])
  const setups = useMemo(() => setupResults(list), [list])
  const others = useMemo(() => otherTagRows(list), [list])
  const tagged = setups.some(s => s.stats.count > 0)

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="rounded-xl p-5 flex flex-col sm:flex-row sm:items-center gap-4" style={card}>
        <div className="flex-1">
          <p className="text-sm">Study notes on the ICT concepts, in short, with your own results for each.</p>
          <p className="text-xs mt-1" style={muted}>
            The explanations are a quick summary written for this journal. For the full material, go to The Inner Circle Trader site.
          </p>
        </div>
        <a href={ICT_SITE} target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold shrink-0" style={{ background: 'var(--accent)', color: '#000' }}>
          theinnercircletraders.com <ExternalLink size={13} />
        </a>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg p-0.5" style={card} role="group" aria-label="Results from">
          {(['live', 'backtest'] as const).map(s => (
            <button key={s} onClick={() => setSource(s)} aria-pressed={source === s}
              className="px-3 py-1.5 rounded-md text-xs font-semibold"
              style={source === s ? { background: 'var(--accent)', color: '#000' } : muted}>
              {s === 'live' ? `Live trades (${trades.length})` : `Backtests (${backtests.length})`}
            </button>
          ))}
        </div>
        <p className="text-xs" style={muted}>
          {source === 'live' ? 'Live trades follow the account picked in the sidebar.' : 'Backtests count across all accounts.'}
        </p>
      </div>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold">By time of day <span className="font-normal" style={muted}>— from every {source === 'live' ? 'trade' : 'backtest'}’s entry time</span></h2>
        {windows.map(({ concept, table }) => (
          <div key={concept.id} className="space-y-2">
            <div>
              <h3 className="text-sm font-semibold">{concept.name}</h3>
              <p className="text-sm mt-1" style={muted}>{concept.about}</p>
            </div>
            {table.rows.some(r => r.count > 0) ? (
              // Empty windows are listed in the note, not as rows: a row of "0% · +$0.00"
              // reads like a result.
              <BreakdownTable title={`Your ${what} by ${concept.name.toLowerCase()}`} rows={table.rows.filter(r => r.count > 0)} valueHeader="Window"
                note={[
                  concept.note,
                  table.rows.some(r => r.count === 0) && `No ${what} in: ${table.rows.filter(r => r.count === 0).map(r => r.label).join(', ')}.`,
                  table.untimed > 0 && `${table.untimed} ${table.untimed === 1 ? `${what.slice(0, -1)} has` : `${what} have`} no entry time and ${table.untimed === 1 ? 'isn’t' : 'aren’t'} counted.`,
                ].filter(Boolean).join(' ')} />
            ) : (
              <p className="text-sm" style={muted}>No {what} with an entry time yet.</p>
            )}
          </div>
        ))}
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold">Setups <span className="font-normal" style={muted}>— from your tags</span></h2>
          <p className="text-xs mt-1" style={muted}>
            A {source === 'live' ? 'trade' : 'backtest'} counts for a setup when its setup tags, strategy or playbook contain one of the words listed.
            {!tagged && ` None of your ${what} carry these words yet.`}
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {setups.map(({ concept, stats, matched }) => (
            <div key={concept.id} className="rounded-xl p-5 flex flex-col gap-3" style={card}>
              <h3 className="text-sm font-semibold">{concept.name}</h3>
              <p className="text-sm" style={muted}>{concept.about}</p>
              <p className="text-xs" style={muted}>Counts tags with: {concept.words.join(', ')}</p>
              <div className="mt-auto pt-3 text-sm" style={{ borderTop: '1px solid var(--border)' }}>
                {stats.count === 0 ? (
                  <span style={muted}>No tagged {what} yet.</span>
                ) : (
                  <>
                    <span className="font-semibold">{stats.count} {stats.count === 1 ? what.slice(0, -1) : what}</span>
                    <span style={muted}> · {stats.winRate}% win · </span>
                    <span className="font-semibold" style={{ color: stats.netPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{signedUsd(stats.netPnl)}</span>
                    <span style={muted}> net · {signedUsd(stats.avgPnl)} avg</span>
                    {stats.count < MIN_SAMPLE && <p className="text-xs mt-1" style={muted}>Too few to judge yet ({MIN_SAMPLE}+ needed).</p>}
                    <p className="text-xs mt-1" style={muted}>From your tags: {matched.join(', ')}</p>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {others.length > 0 && (
        <BreakdownTable title="Your other tags" rows={others} valueHeader="Tag"
          note="Tags and strategies that none of the setups above recognise." />
      )}
    </div>
  )
}
