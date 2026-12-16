'use client'

import { useState } from 'react'
import { MNQ_STATS, closestCutoff, withinCI, pct, pts, perContract, type PeriodStats } from '@/lib/marketStats'

const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }
const th = 'px-4 py-2 text-xs uppercase tracking-wider font-normal'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Formatted by hand, not with toLocaleDateString, so server and browser agree.
const day = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return `${MONTHS[m - 1]} ${d}, ${y}`
}
const monthLabel = (s: string) => {
  const [y, m] = s.split('-')
  return m ? `${MONTHS[Number(m) - 1]} ${y}` : s
}
const range = (a: number, b: number) => `${a.toFixed(1)}–${b.toFixed(1)}`

function Table({ title, head, rows, note }: { title: string; head: string[]; rows: (string | number)[][]; note?: string }) {
  return (
    <div className="rounded-xl overflow-hidden" style={card}>
      <h3 className="text-sm font-semibold px-6 pt-5 pb-3">{title}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)', ...muted }}>
              {head.map((h, i) => (
                <th key={h} className={`${th} ${i === 0 ? 'text-left pl-6' : 'text-right'} ${i === head.length - 1 ? 'pr-6' : ''}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map(r => (
              <tr key={String(r[0])} style={{ borderBottom: '1px solid var(--border)' }}>
                {r.map((v, i) => (
                  <td key={i} className={`px-4 py-2 ${i === 0 ? 'text-left pl-6' : 'text-right'} ${i === r.length - 1 ? 'pr-6' : ''}`}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note && <p className="text-xs px-6 py-3" style={muted}>{note}</p>}
    </div>
  )
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl p-4" style={card}>
      <p className="text-xs uppercase tracking-wider" style={muted}>{label}</p>
      <p className="text-2xl font-semibold mt-1 tabular-nums">{value}</p>
      <p className="text-xs mt-1" style={muted}>{sub}</p>
    </div>
  )
}

export default function StatsClient() {
  const s = MNQ_STATS
  const [id, setId] = useState(s.periods[0].id)
  const p: PeriodStats = s.periods.find(x => x.id === id) ?? s.periods[0]
  const c = p.orb.counts
  const near = closestCutoff(p.cutoffs, s.claim.value)
  const holds = withinCI(p.orb.onlyOneCI, s.claim.value)
  const h = p.hour
  const e = p.extension
  const byMonth = p.breakdown.by === 'month'

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="rounded-xl p-5 flex flex-col sm:flex-row sm:items-center gap-4" style={card}>
        <div className="flex-1">
          <p className="text-sm">{s.instrument} opening-range and 10–11am stats, from Databento market data.</p>
          <p className="text-xs mt-1" style={muted}>
            {day(p.start)} – {day(p.end)} · {p.days.toLocaleString('en-US')} trading days · updated {day(s.generatedAt)}
          </p>
        </div>
        <div className="inline-flex rounded-lg p-0.5 shrink-0" style={card} role="group" aria-label="Period">
          {s.periods.map(x => (
            <button key={x.id} onClick={() => setId(x.id)} aria-pressed={id === x.id}
              className="px-3 py-1.5 rounded-md text-xs font-semibold"
              style={id === x.id ? { background: 'var(--green)', color: '#000' } : muted}>
              {x.label}
            </button>
          ))}
        </div>
      </div>

      <section className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold">9–10am opening range <span className="font-normal" style={muted}>— does price break it before the close?</span></h2>
          <p className="text-xs mt-1" style={muted}>
            The range is the 9:00–10:00 ET high and low. A break means price trades at least one tick beyond it between 10:00 and 16:00.
          </p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Tile label="Only one side" value={pct(p.orb.onlyOne)} sub={`${c.highOnly} high · ${c.lowOnly} low`} />
          <Tile label="Both sides" value={pct(p.orb.both)} sub={`${c.both} days`} />
          <Tile label="Neither" value={pct(p.orb.neither)} sub={`${c.neither} days`} />
          <Tile label="At least one" value={pct(p.orb.atLeastOne)} sub={`${p.days - c.neither} of ${p.days} days`} />
        </div>
        <div className="rounded-xl p-4 text-sm" style={{ ...card, borderLeft: `3px solid ${holds ? 'var(--green)' : 'var(--red)'}` }}>
          <p className="font-semibold">The “{s.claim.text} {s.claim.value}%” stat {holds ? 'holds up' : 'doesn’t hold through the close'}</p>
          <p className="mt-1" style={muted}>
            Through 16:00, only one side broke on {pct(p.orb.onlyOne)} of days (95% range {range(...p.orb.onlyOneCI)}%).
            {!holds && ` The closest match is counting only until ${near.time}: ${pct(near.onlyOne)}.`}
          </p>
        </div>
        <Table title="When you stop counting" head={['Count until', 'Only one side', 'Both sides', 'At least one']}
          rows={p.cutoffs.map(x => [x.time, pct(x.onlyOne), pct(x.both), pct(x.atLeastOne)])}
          note="The longer you hold, the more often price comes back through the other side." />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl p-5 text-sm space-y-1" style={card}>
            <h3 className="font-semibold">First break</h3>
            <p style={muted}>The high broke first on {pct(p.firstBreak.high)} of days and the low on {pct(p.firstBreak.low)}.</p>
            <p style={muted}>Half of first breaks came by {p.firstBreak.medianTime}. {pct(p.firstBreak.by1030)} came by 10:30 and {pct(p.firstBreak.by1100)} by 11:00.</p>
          </div>
          <div className="rounded-xl p-5 text-sm space-y-1" style={card}>
            <h3 className="font-semibold">When both sides broke</h3>
            <p style={muted}>On the {p.secondSide.days} days both sides broke, price typically reached the other side around {p.secondSide.medianTime}.</p>
            <p style={muted}>{pct(p.secondSide.after1300)} of those came after 13:00, so a stop at the other end of the range is at risk all day.</p>
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold">The 10–11am hour <span className="font-normal" style={muted}>— how many points it moves</span></h2>
          <p className="text-xs mt-1" style={muted}>
            Points grow with price: {s.instrument} averaged {h.avgPrice.toLocaleString('en-US')} at 10:00 in this period. {s.instrument} is ${s.pointValue} a point.
          </p>
        </div>
        <Table title="Size of the hour" head={['Measure', 'Average', 'Median', 'Middle half', 'Average per contract']}
          rows={[
            ['Net move (10:00 open to 11:00 close, either direction)', pts(h.net.mean), pts(h.net.median), range(h.net.p25, h.net.p75), perContract(h.net.mean, s.pointValue)],
            ['Range (high minus low)', pts(h.range.mean), pts(h.range.median), range(h.range.p25, h.range.p75), perContract(h.range.mean, s.pointValue)],
            ['9–10am range, for comparison', pts(h.orRange.mean), pts(h.orRange.median), range(h.orRange.p25, h.orRange.p75), perContract(h.orRange.mean, s.pointValue)],
          ]}
          note={`The median is the better planning number: a few big days pull the average up. The hour closed up on ${pct(h.upPct)} of days (average ${h.signedMean > 0 ? '+' : ''}${h.signedMean.toFixed(1)} pts), so there's no direction bias. Its range is typically ${h.rangeRatio.toFixed(2)}× the 9–10 range.`} />
        <Table title="How far price ran past the 9–10 range" head={['Distance past the broken level', 'Share of days']}
          rows={e.reach.map(r => [`${r.pts}+ pts`, pct(r.pct)])}
          note={`${e.days} days when only one side broke by 11:00, measured from 10:00 to 11:00. The median run was ${pts(e.median)}, about ${e.rangeMultiple.toFixed(2)}× the 9–10 range. Breaks of the high ran ${pts(e.high.mean)} on average, breaks of the low ${pts(e.low.mean)}.`} />
      </section>

      <Table title={byMonth ? 'By month' : 'By year'}
        head={[byMonth ? 'Month' : 'Year', 'Days', 'Only one side', 'Both', 'Neither', '10–11 net avg', '10–11 range avg']}
        rows={p.breakdown.rows.map(r => [byMonth ? monthLabel(r.label) : r.label, r.days, pct(r.onlyOne), pct(r.both), pct(r.neither), pts(r.netAvg), pts(r.rangeAvg)])}
        note={byMonth ? 'About 20 trading days a month, so a single month is mostly noise. Read it as a hint that conditions change.' : undefined} />

      <div className="text-xs space-y-1" style={muted}>
        <p className="font-semibold">How these are counted</p>
        <p>Range: {s.definitions.range}. Break: {s.definitions.break}. Window: {s.definitions.window}.</p>
        <p>{s.definitions.days}</p>
        <p>Data: {s.source}. To refresh, run scripts/export_stats.py in the back testing MNQ project.</p>
      </div>
    </div>
  )
}
