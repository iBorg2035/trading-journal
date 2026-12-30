'use client'

import { useState } from 'react'
import {
  MNQ_STATS, checkClaim, byNextHour, clock, beforeOpen, pct, pts, perContract,
  type PeriodStats, type RangeStats,
} from '@/lib/marketStats'

const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }
const th = 'px-4 py-2 text-xs uppercase tracking-wider font-normal'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// Outcome colours: one side held (green), both sides went (red), no break (grey).
const TONE = { onlyOne: 'var(--green)', both: 'var(--red)', neither: 'var(--text-muted)' }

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

function Tile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className="rounded-xl p-4" style={{ ...card, ...(tone ? { borderTop: `3px solid ${tone}` } : {}) }}>
      <p className="text-xs uppercase tracking-wider" style={muted}>{label}</p>
      <p className="text-2xl font-semibold mt-1 tabular-nums">{value}</p>
      <p className="text-xs mt-1" style={muted}>{sub}</p>
    </div>
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string
}) {
  return (
    <div className="inline-flex flex-wrap rounded-lg p-0.5 shrink-0" style={card} role="group" aria-label={label}>
      {options.map(o => (
        <button key={o.id} onClick={() => onChange(o.id)} aria-pressed={value === o.id}
          className="px-3 py-1.5 rounded-md text-xs font-semibold"
          style={value === o.id ? { background: 'var(--accent)', color: '#000' } : muted}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

// Only one side / both / neither as one bar.
function OutcomeBar({ s }: { s: { onlyOne: number; both: number; neither: number } }) {
  return (
    <div className="flex h-2 w-full rounded-full overflow-hidden" style={{ background: 'var(--border)' }}
      role="img" aria-label={`Only one side ${pct(s.onlyOne)}, both ${pct(s.both)}, neither ${pct(s.neither)}`}>
      <div style={{ width: `${s.onlyOne}%`, background: TONE.onlyOne }} />
      <div style={{ width: `${s.both}%`, background: TONE.both }} />
      <div style={{ width: `${s.neither}%`, background: TONE.neither, opacity: 0.5 }} />
    </div>
  )
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs" style={muted}>
      {([['onlyOne', 'Only one side'], ['both', 'Both sides'], ['neither', 'Neither']] as const).map(([k, l]) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: TONE[k], opacity: k === 'neither' ? 0.5 : 1 }} />{l}
        </span>
      ))}
    </div>
  )
}

// Every range side by side; a row picks the one shown in detail below.
function Overview({ p, selected, onSelect }: { p: PeriodStats; selected: string; onSelect: (id: string) => void }) {
  const maxRange = Math.max(...p.ranges.map(r => r.hour.orRange.median))
  return (
    <div className="rounded-xl overflow-hidden" style={card}>
      <div className="px-6 pt-5 pb-3 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Side by side</h2>
          <p className="text-xs mt-1" style={muted}>Each range is the high and low of those minutes. Pick one for the details.</p>
        </div>
        <Legend />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)', ...muted }}>
              <th className={`${th} text-left pl-6`}>Range</th>
              <th className={`${th} text-left`}>Size</th>
              <th className={`${th} text-left min-w-48`}>Within the next hour</th>
              <th className={`${th} text-left min-w-52`}>Through 16:00</th>
              <th className={`${th} text-right whitespace-nowrap`}>High first</th>
              <th className={`${th} text-right pr-6 whitespace-nowrap`}>Next hour</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {p.ranges.map(r => {
              const n = byNextHour(r)
              const on = r.id === selected
              return (
                <tr key={r.id} onClick={() => onSelect(r.id)} className="cursor-pointer"
                  style={{ borderBottom: '1px solid var(--border)', background: on ? 'var(--bg-hover)' : undefined, boxShadow: on ? 'inset 3px 0 0 var(--accent)' : undefined }}>
                  <td className="px-4 py-3 pl-6">
                    <button onClick={e => { e.stopPropagation(); onSelect(r.id) }} aria-pressed={on} className="font-semibold text-left">
                      {r.label}
                    </button>
                    <div className="text-xs" style={muted}>{r.days.toLocaleString('en-US')} days</div>
                  </td>
                  <td className="px-4 py-3 w-32">
                    <div>{r.hour.orRange.median.toFixed(0)} pts</div>
                    <div className="h-1.5 mt-1 rounded-full" style={{ width: `${(r.hour.orRange.median / maxRange) * 100}%`, background: 'var(--text-muted)', opacity: 0.6 }} />
                  </td>
                  <td className="px-4 py-3">
                    {n && <>
                      <div className="text-xs mb-1 whitespace-nowrap"><span className="font-semibold">{pct(n.onlyOne)}</span> <span style={muted}>one side by {clock(r.nextEnd)}</span></div>
                      <OutcomeBar s={n} />
                    </>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-xs mb-1 whitespace-nowrap"><span className="font-semibold">{pct(r.orb.onlyOne)}</span> <span style={muted}>one side · {pct(r.orb.both)} both</span></div>
                    <OutcomeBar s={r.orb} />
                  </td>
                  <td className="px-4 py-3 text-right">{pct(r.firstBreak.high)}</td>
                  <td className="px-4 py-3 text-right pr-6">
                    <span className="whitespace-nowrap">{r.hour.net.median.toFixed(0)} pts</span>
                    <div className="text-xs whitespace-nowrap" style={muted}>typical move, {r.nextLabel}</div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs px-6 py-3" style={muted}>
        Size and move are medians. Premarket ranges are small, so the regular session usually runs through both sides by the close.
        The shorter window is the better read for them.
      </p>
    </div>
  )
}

function RangeDetail({ r, pointValue, instrument }: { r: RangeStats; pointValue: number; instrument: string }) {
  const c = r.orb.counts
  const claims = MNQ_STATS.claims.filter(x => x.rangeId === r.id)
  const h = r.hour
  const e = r.extension
  const byMonth = r.breakdown.by === 'month'
  const pre = beforeOpen(r.end)

  return (
    <>
      <section className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold">{r.label} range <span className="font-normal" style={muted}>— does price break it before the close?</span></h2>
          <p className="text-xs mt-1" style={muted}>
            The range is the {clock(r.start)}–{clock(r.end)} ET high and low. A break means price trades at least one tick beyond it between {clock(r.end)} and 16:00.
          </p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Tile label="Only one side" value={pct(r.orb.onlyOne)} sub={`${c.highOnly} high · ${c.lowOnly} low`} tone={TONE.onlyOne} />
          <Tile label="Both sides" value={pct(r.orb.both)} sub={`${c.both} days`} tone={TONE.both} />
          <Tile label="Neither" value={pct(r.orb.neither)} sub={`${c.neither} days`} tone={TONE.neither} />
          <Tile label="At least one" value={pct(r.orb.atLeastOne)} sub={`${(r.days - c.neither).toLocaleString('en-US')} of ${r.days.toLocaleString('en-US')} days`} />
        </div>
        {claims.map(claim => {
          const { measured, ci, holds, near } = checkClaim(r, claim)
          const what = claim.measure === 'both' ? 'both sides' : 'only one side'
          return (
            <div key={claim.text} className="rounded-xl p-4 text-sm" style={{ ...card, borderLeft: `3px solid ${holds ? 'var(--green)' : 'var(--red)'}` }}>
              <p className="font-semibold">The “{claim.text} {claim.value}%” stat {holds ? 'holds up' : 'doesn’t hold through the close'}</p>
              <p className="mt-1" style={muted}>
                Through 16:00, {what} broke on {pct(measured)} of days (95% range {range(...ci)}%).
                {!holds && ` The closest match is counting only until ${clock(near.time)}: ${pct(near[claim.measure])}.`}
              </p>
            </div>
          )
        })}
        <div className="rounded-xl overflow-hidden" style={card}>
          <div className="px-6 pt-5 pb-3 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
            <h3 className="text-sm font-semibold">When you stop counting</h3>
            <Legend />
          </div>
          <div className="px-6 pb-4 space-y-3 tabular-nums">
            {r.cutoffs.map(x => (
              <div key={x.time} className="grid grid-cols-[3.5rem_1fr] sm:grid-cols-[3.5rem_1fr_auto] items-center gap-x-4 gap-y-1">
                <span className="text-sm font-semibold">{clock(x.time)}{x.time === '09:30' && <span className="block text-[10px] font-normal" style={muted}>open</span>}</span>
                <OutcomeBar s={x} />
                <span className="text-xs col-start-2 sm:col-start-auto whitespace-nowrap" style={muted}>
                  <span style={{ color: 'var(--text)' }}>{pct(x.onlyOne)}</span> one side · {pct(x.both)} both · {pct(x.neither)} neither
                </span>
              </div>
            ))}
          </div>
          <p className="text-xs px-6 py-3" style={{ ...muted, borderTop: '1px solid var(--border)' }}>
            Counted from {clock(r.end)}. The longer you hold, the more often price comes back through the other side.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl p-5 text-sm space-y-1" style={card}>
            <h3 className="font-semibold">First break</h3>
            <p style={muted}>The high broke first on {pct(r.firstBreak.high)} of days and the low on {pct(r.firstBreak.low)}.</p>
            <p style={muted}>Half of first breaks came by {clock(r.firstBreak.medianTime)}. {pct(r.firstBreak.within30)} came within 30 minutes and {pct(r.firstBreak.within60)} within an hour.</p>
          </div>
          <div className="rounded-xl p-5 text-sm space-y-1" style={card}>
            <h3 className="font-semibold">When both sides broke</h3>
            {r.secondSide.days === 0 || !r.secondSide.medianTime ? (
              <p style={muted}>Both sides never broke on the same day in this period.</p>
            ) : (
              <>
                <p style={muted}>On the {r.secondSide.days} days both sides broke, price typically reached the other side around {clock(r.secondSide.medianTime)}.</p>
                <p style={muted}>
                  {pre
                    ? `${pct(r.secondSide.afterOpen)} of those came after the 9:30 open.`
                    : `${pct(r.secondSide.after1300)} of those came after 13:00, so a stop at the other end of the range is at risk all day.`}
                </p>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold">The {r.nextLabel} hour <span className="font-normal" style={muted}>— how many points it moves</span></h2>
          <p className="text-xs mt-1" style={muted}>
            Points grow with price: {instrument} averaged {h.avgPrice.toLocaleString('en-US')} at {clock(r.end)} in this period. {instrument} is ${pointValue} a point.
          </p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Tile label="Typical net move" value={`${h.net.median.toFixed(0)} pts`} sub={`average ${pts(h.net.mean)} · ${perContract(h.net.mean, pointValue)}`} />
          <Tile label="Typical range" value={`${h.range.median.toFixed(0)} pts`} sub={`average ${pts(h.range.mean)} · ${perContract(h.range.mean, pointValue)}`} />
          <Tile label="Closed up" value={pct(h.upPct)} sub={`average ${h.signedMean > 0 ? '+' : ''}${h.signedMean.toFixed(1)} pts`} />
          <Tile label="Vs the range" value={`${h.rangeRatio.toFixed(2)}×`} sub={`the ${r.label} range’s size`} />
        </div>
        <Table title="Size of the hour" head={['Measure', 'Average', 'Median', 'Middle half', 'Average per contract']}
          rows={[
            [`Net move (${clock(r.end)} open to ${clock(r.nextEnd)} close, either direction)`, pts(h.net.mean), pts(h.net.median), range(h.net.p25, h.net.p75), perContract(h.net.mean, pointValue)],
            ['Range (high minus low)', pts(h.range.mean), pts(h.range.median), range(h.range.p25, h.range.p75), perContract(h.range.mean, pointValue)],
            [`${r.label} range, for comparison`, pts(h.orRange.mean), pts(h.orRange.median), range(h.orRange.p25, h.orRange.p75), perContract(h.orRange.mean, pointValue)],
          ]}
          note="The median is the better planning number: a few big days pull the average up." />
        <div className="rounded-xl overflow-hidden" style={card}>
          <h3 className="text-sm font-semibold px-6 pt-5 pb-3">How far price ran past the {r.label} range</h3>
          <div className="px-6 pb-4 space-y-3 tabular-nums">
            {e.reach.map(q => (
              <div key={q.pts} className="grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-4">
                <span className="text-sm">{q.pts}+ pts</span>
                <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--border)' }}>
                  <div className="h-full rounded-full" style={{ width: `${q.pct}%`, background: 'var(--green)' }} />
                </div>
                <span className="text-sm text-right font-semibold">{pct(q.pct)}</span>
              </div>
            ))}
          </div>
          <p className="text-xs px-6 py-3" style={{ ...muted, borderTop: '1px solid var(--border)' }}>
            {e.days} days when only one side broke by {clock(r.nextEnd)}, measured from {clock(r.end)} to {clock(r.nextEnd)}.
            The median run was {pts(e.median)}, about {e.rangeMultiple.toFixed(2)}× the range.
            Breaks of the high ran {pts(e.high.mean)} on average, breaks of the low {pts(e.low.mean)}.
          </p>
        </div>
      </section>

      <Table title={`${r.label} range ${byMonth ? 'by month' : 'by year'}`}
        head={[byMonth ? 'Month' : 'Year', 'Days', 'Only one side', 'Both', 'Neither', `${r.label} range avg`, `${r.nextLabel} net avg`, `${r.nextLabel} range avg`]}
        rows={r.breakdown.rows.map(x => [byMonth ? monthLabel(x.label) : x.label, x.days, pct(x.onlyOne), pct(x.both), pct(x.neither), pts(x.rangeAvg), pts(x.netAvg), pts(x.nextRangeAvg)])}
        note={byMonth ? 'About 20 trading days a month, so a single month is mostly noise. Read it as a hint that conditions change.' : 'Break shares are counted through 16:00.'} />
    </>
  )
}

export default function StatsClient() {
  const s = MNQ_STATS
  const [periodId, setPeriodId] = useState(s.periods[0].id)
  const [rangeId, setRangeId] = useState('0900')
  const p = s.periods.find(x => x.id === periodId) ?? s.periods[0]
  const r = p.ranges.find(x => x.id === rangeId) ?? p.ranges[p.ranges.length - 1]

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="rounded-xl p-5 flex flex-col sm:flex-row sm:items-center gap-4" style={card}>
        <div className="flex-1">
          <p className="text-sm">{s.instrument} opening-range stats, from Databento market data.</p>
          <p className="text-xs mt-1" style={muted}>
            {day(p.start)} – {day(p.end)} · {r.days.toLocaleString('en-US')} trading days · updated {day(s.generatedAt)}
          </p>
        </div>
        <Segmented label="Period" value={periodId} onChange={setPeriodId} options={s.periods.map(x => ({ id: x.id, label: x.label }))} />
      </div>

      <Overview p={p} selected={r.id} onSelect={setRangeId} />

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2" style={{ borderTop: '1px solid var(--border)' }}>
        <h2 className="text-base font-semibold pt-4">{r.label} in detail</h2>
        <div className="sm:pt-4">
          <Segmented label="Range" value={r.id} onChange={setRangeId} options={p.ranges.map(x => ({ id: x.id, label: x.label }))} />
        </div>
      </div>

      <RangeDetail key={`${p.id}-${r.id}`} r={r} pointValue={s.pointValue} instrument={s.instrument} />

      <div className="text-xs space-y-1" style={muted}>
        <p className="font-semibold">How these are counted</p>
        <p>Range: {s.definitions.range}. Break: {s.definitions.break}. Window: {s.definitions.window}, unless a shorter cutoff is shown.</p>
        <p>{s.definitions.days}</p>
        <p>
          Data: {s.source}. To refresh, run scripts/export_stats.py in the back testing MNQ project, then scripts/half-hour-range.mjs in this one:
          9:30–10am is counted from the prices Replay uses, which come from Yahoo since mid-September 2026.
        </p>
      </div>
    </div>
  )
}
