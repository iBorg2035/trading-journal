'use client'

import { useMemo, useState } from 'react'
import { ChevronDown, Radio } from 'lucide-react'
import {
  MNQ_FINDINGS, filterFindings, sortFindings, knownLabel, WHEN_LABEL,
  type Basis, type When, type FindingSort, type Finding, type FindingPeriod,
} from '@/lib/findings'
import type { SetupStatus } from '@/lib/marketSignals'
import { Segmented } from './StatsClient'

// Today's market-signal checks (lib/marketSignals), for the findings that are live alerts.
export interface LiveSignals { summary: string; statuses: SetupStatus[] }

const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }
const LIVE = 'var(--purple)'
const PICK = '#f59e0b' // a stat you asked to track that misses the 75% bar
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// Formatted by hand, not with toLocaleDateString, so server and browser agree.
const day = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return `${MONTHS[m - 1]} ${d}, ${y}`
}
const pct = (x: number) => `${x.toFixed(1)}%`

const MIN_OPTIONS = ['0', '60', '70', '75', '80', '85', '90'] as const
const BASIS: { id: Basis; label: string }[] = [
  { id: 'both', label: 'Both periods' },
  { id: 'recent', label: 'Last 12 months' },
  { id: 'all', label: 'All history' },
]
const SORTS: { id: FindingSort; label: string }[] = [
  { id: 'win', label: 'Win rate' },
  { id: 'lift', label: 'Edge over baseline' },
  { id: 'time', label: 'Time of day' },
]

// How often it happened (fill) against the baseline (tick), on a 0-100 scale.
function PctBar({ p, hit }: { p: FindingPeriod; hit: boolean }) {
  return (
    <div className="relative h-2 w-full rounded-full mt-2" style={{ background: 'var(--border)' }}
      role="img" aria-label={`${pct(p.pct)}, baseline ${pct(p.basePct)}`}>
      <div className="h-2 rounded-full" style={{ width: `${p.pct}%`, background: hit ? 'var(--green)' : 'var(--text-muted)', opacity: hit ? 1 : 0.6 }} />
      <div className="absolute -top-1 h-4 w-0.5 rounded" title={`Baseline ${pct(p.basePct)}`}
        style={{ left: `calc(${Math.min(100, Math.max(0, p.basePct))}% - 1px)`, background: 'var(--text)' }} />
    </div>
  )
}

function PeriodStat({ label, p, hit }: { label: string; p: FindingPeriod; hit: boolean }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wider" style={muted}>{label}</p>
      <p className="mt-0.5">
        <span className="text-2xl font-semibold tabular-nums" style={{ color: hit ? 'var(--green)' : 'var(--text)' }}>{pct(p.pct)}</span>
        <span className="text-xs ml-2" style={muted}>{p.n.toLocaleString('en-US')} days · {p.lo.toFixed(0)}–{p.hi.toFixed(0)}%</span>
      </p>
      <PctBar p={p} hit={hit} />
      <p className="text-xs mt-1.5 tabular-nums" style={muted}>Baseline {pct(p.basePct)} · {p.pct - p.basePct >= 0 ? '+' : ''}{(p.pct - p.basePct).toFixed(1)} pts</p>
    </div>
  )
}

function Badge({ children, color, solid }: { children: React.ReactNode; color: string; solid?: boolean }) {
  return (
    <span className="text-xs font-semibold px-2 py-0.5 rounded-full"
      style={solid ? { background: color, color: '#000' } : { border: `1px solid ${color}`, color }}>
      {children}
    </span>
  )
}

// One finding as a compact row (title and both win rates) that opens to the details.
function MiniPct({ label, p, hit }: { label: string; p: FindingPeriod; hit: boolean }) {
  return (
    <div className="w-28">
      <p className="text-[10px] uppercase tracking-wider" style={muted}>{label}</p>
      <p className="text-lg font-semibold tabular-nums leading-tight" style={{ color: hit ? 'var(--green)' : 'var(--text)' }}>
        {pct(p.pct)}<span className="text-[11px] font-normal ml-1" style={muted}>{p.n}d</span>
      </p>
      <div className="relative h-1.5 w-full rounded-full mt-1" style={{ background: 'var(--border)' }}>
        <div className="h-1.5 rounded-full" style={{ width: `${p.pct}%`, background: hit ? 'var(--green)' : 'var(--text-muted)', opacity: hit ? 1 : 0.6 }} />
        <div className="absolute -top-0.5 h-2.5 w-0.5 rounded" style={{ left: `calc(${Math.min(100, Math.max(0, p.basePct))}% - 1px)`, background: 'var(--text)' }} />
      </div>
    </div>
  )
}

function FindingCard({ f, status, open, onToggle }: { f: Finding; status?: SetupStatus; open: boolean; onToggle: () => void }) {
  const hit = f.status === 'hit'
  const pick = f.status === 'pick'
  return (
    <div className="rounded-xl" style={{ ...card, ...(hit ? { borderLeft: '3px solid var(--green)' } : pick ? { borderLeft: `3px solid ${PICK}` } : {}) }}>
      <button onClick={onToggle} aria-expanded={open}
        className="w-full text-left px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            {hit ? <Badge color="var(--green)" solid>Hit {f.hit}</Badge>
              : pick ? <Badge color={PICK} solid>Your pick</Badge>
              : <Badge color="var(--text-muted)">Miss</Badge>}
            <span className="text-xs" style={muted}>{knownLabel(f.known)}</span>
            {status && <Badge color={LIVE} solid={status.state === 'fired'}><Radio size={11} className="inline -mt-0.5 mr-1" />{status.state === 'fired' ? 'Fired today' : 'Live alert'}</Badge>}
          </div>
          <p className="font-semibold">{f.title}</p>
        </div>
        <div className="flex items-center gap-4 shrink-0">
          <MiniPct label="Last 12 mo" p={f.recent} hit={hit} />
          <MiniPct label="All history" p={f.all} hit={hit} />
          <ChevronDown size={16} style={{ ...muted, transform: open ? 'rotate(180deg)' : undefined }} />
        </div>
      </button>
      {open && (
        <div className="px-5 pb-5 pt-4" style={{ borderTop: '1px solid var(--border)' }}>
          <p className="text-sm"><span style={muted}>Setup:</span> {f.setup}</p>
          <p className="text-sm"><span style={muted}>Outcome:</span> {f.outcome}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mt-4">
            <PeriodStat label="Last 12 months" p={f.recent} hit={hit} />
            <PeriodStat label="All history" p={f.all} hit={hit} />
          </div>
          <p className="text-xs mt-2" style={muted}>Baseline (tick on the bar): {f.baseline}.</p>
          {(hit || pick) && f.use && <p className="text-sm mt-3"><span className="font-semibold">How to use it:</span> {f.use}</p>}
          {!hit && !pick && f.reason && <p className="text-sm mt-3"><span className="font-semibold">Why it missed:</span> {f.reason}</p>}
          {f.caveat && <p className="text-xs mt-2" style={muted}>{f.caveat}</p>}
          {status && (
            <p className="text-xs mt-3 rounded-lg px-3 py-2" style={{ background: 'color-mix(in srgb, var(--purple) 10%, transparent)', color: 'var(--text)' }}>
              <b>Live alert, checked {status.meta.when}.</b> {status.text}
            </p>
          )}
          {f.script && <p className="text-xs mt-3" style={muted}>Script: {f.script} (back testing MNQ project)</p>}
        </div>
      )}
    </div>
  )
}

export default function FindingsView({ live }: { live: LiveSignals }) {
  const data = MNQ_FINDINGS
  // 70% by default so your picks show; with misses hidden, the rest are hits (75%+).
  const [minPct, setMinPct] = useState<(typeof MIN_OPTIONS)[number]>('70')
  const [basis, setBasis] = useState<Basis>('both')
  const [hitsOnly, setHitsOnly] = useState(true)
  const [when, setWhen] = useState<When>('any')
  const [sort, setSort] = useState<FindingSort>('win')
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set())
  const toggle = (id: string) => setOpenIds(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  const hits = data.findings.filter(f => f.status === 'hit').length
  const picks = data.findings.filter(f => f.status === 'pick').length
  const shown = useMemo(
    () => sortFindings(filterFindings(data.findings, { minPct: Number(minPct), basis, hitsOnly, when }), sort, basis),
    [data.findings, minPct, basis, hitsOnly, when, sort],
  )

  return (
    <div className="space-y-5 max-w-5xl">
      <div className="rounded-xl p-5" style={card}>
        <p className="text-sm">
          {data.instrument} setups from the stat hunt: {data.findings.length} ideas tested, {hits} hits{picks ? `, and ${picks} ${picks === 1 ? 'pick' : 'picks'} you asked to track under the 75% bar` : ''}.
        </p>
        <p className="text-xs mt-1" style={muted}>
          {day(data.start)} – {day(data.end)} · last 12 months from {day(data.recentFrom)} · updated {day(data.generatedAt)}
        </p>
        <div className="flex items-start gap-2 text-xs mt-3 rounded-lg px-3 py-2" style={{ background: 'color-mix(in srgb, var(--purple) 10%, transparent)' }}>
          <Radio size={14} style={{ color: LIVE }} className="shrink-0 mt-0.5" />
          <span>
            <span className="font-semibold">Live alerts:</span> the {live.statuses.length} setups that can be known by 11:00 ET (hits and your picks) are watched for every morning. {live.summary}
          </span>
        </div>
      </div>

      <div className="rounded-xl p-5 space-y-3" style={card}>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs w-28 shrink-0" style={muted}>Win rate at least</span>
          <Segmented label="Minimum win rate" value={minPct} onChange={setMinPct}
            options={MIN_OPTIONS.map(v => ({ id: v, label: v === '0' ? 'Any' : `${v}%` }))} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs w-28 shrink-0" style={muted}>Measured on</span>
          <Segmented label="Which period the win rate uses" value={basis} onChange={setBasis} options={BASIS} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs w-28 shrink-0" style={muted}>Known</span>
          <Segmented label="When you know the setup" value={when} onChange={setWhen}
            options={(Object.keys(WHEN_LABEL) as When[]).map(w => ({ id: w, label: WHEN_LABEL[w] }))} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs w-28 shrink-0" style={muted}>Sort by</span>
          <Segmented label="Sort" value={sort} onChange={setSort} options={SORTS} />
          <label className="flex items-center gap-2 text-xs cursor-pointer sm:ml-auto">
            <input type="checkbox" checked={hitsOnly} onChange={e => setHitsOnly(e.target.checked)} />
            Hide misses
          </label>
        </div>
        <p className="text-xs" style={muted}>
          Showing {shown.length} of {data.findings.length}, {sort === 'time' ? 'earliest known first' : 'best first'}. Click one for the setup, how to use it and the caveats.
          {basis === 'both' ? ' "Both periods" uses the lower of the two win rates.' : ''}
          {!hitsOnly ? ' Misses can still show a high win rate: other days did just as well, or there were too few days.' : ''}
        </p>
      </div>

      {shown.length === 0
        ? <p className="text-sm rounded-xl p-6" style={{ ...card, ...muted }}>Nothing at this win rate. Lower the filter or include misses.</p>
        : shown.map(f => <FindingCard key={f.id} f={f} status={live.statuses.find(s => s.meta.findingId === f.id)} open={openIds.has(f.id)} onToggle={() => toggle(f.id)} />)}

      <div className="text-xs space-y-1" style={muted}>
        <p className="font-semibold">How these are counted</p>
        <p>Win rate: how often the outcome happened on days with the setup. Baseline: the same outcome on {'"'}days without the setup{'"'} unless the card says otherwise; the tick on each bar marks it.</p>
        <p>A hit needs {data.bar}</p>
        <p>Data: {data.source}. To refresh, run scripts/export_findings.py in the back testing MNQ project.</p>
      </div>
    </div>
  )
}
