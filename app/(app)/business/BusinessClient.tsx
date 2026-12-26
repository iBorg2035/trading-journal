'use client'

import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Pencil, Trash2 } from 'lucide-react'
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine, ReferenceDot } from 'recharts'
import { createClient } from '@/lib/supabase/client'
import {
  businessSummary, chargedSoFar, lastAmount, CATEGORY_LABEL, COST_CATEGORIES,
  type BusinessAccount, type BusinessPayout, type CostCategory, type PropCost, type TimelinePoint,
} from '@/lib/propBusiness'

// One series hue for the running total and the category bars, checked with the
// dataviz palette validator against the card surface (#141414): lightness band,
// chroma and contrast all pass.
const SERIES = '#4f8ff7'
const SURFACE = '#141414'

const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${money(Math.abs(n))}`
const axisMoney = (v: number) => {
  const a = Math.abs(v)
  return `${v < 0 ? '-' : ''}$${a >= 10000 ? `${Math.round(a / 1000)}K` : a.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
}
const dayLabel = (d: string, opts: Intl.DateTimeFormatOptions = {}) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC', ...opts })
const monthLabel = (m: string) =>
  new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }
const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }
const pnlColor = (n: number) => (n > 0 ? 'var(--green)' : n < 0 ? 'var(--red)' : 'var(--text)')
const KIND_LABEL: Record<BusinessAccount['kind'], string> = { evaluation: 'Evaluation', performance: 'Funded (PA)', personal: 'Personal' }
const ENDED: Record<BusinessAccount['status'], string> = { active: 'is active', passed: 'passed', failed: 'failed', closed: 'was closed' }

interface Draft {
  id: string | null
  category: CostCategory
  account_id: string
  label: string
  amount: string
  spent_on: string
  monthly: boolean
  ends_on: string
  notes: string
}

type Point = TimelinePoint & { t: number }

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-xl p-5" style={card}>
      <p className="text-sm" style={muted}>{label}</p>
      <p className="text-2xl font-semibold mt-1">{value}</p>
      <p className="text-xs mt-1" style={muted}>{note}</p>
    </div>
  )
}

// Value first, then what it is and what happened that day.
function TimelineTip({ point }: { point: Point | undefined }) {
  if (!point) return null
  return (
    <div className="rounded-lg px-3 py-2 text-xs space-y-0.5" style={{ ...card, boxShadow: '0 4px 12px rgba(0,0,0,0.4)' }}>
      <p className="text-sm font-semibold">{signed(point.total)}</p>
      <p className="flex items-center gap-1.5" style={muted}>
        <span className="inline-block w-3 h-0.5" style={{ background: SERIES }} />
        Running total · {dayLabel(point.date, { weekday: 'short', year: 'numeric' })}
      </p>
      {point.spent > 0 && <p>Spent {money(point.spent)}</p>}
      {point.paidOut > 0 && <p>Payout {money(point.paidOut)}</p>}
    </div>
  )
}

export default function BusinessClient({ accounts, costs, payouts, today, editable }: {
  accounts: BusinessAccount[]
  costs: PropCost[]
  payouts: BusinessPayout[]
  today: string       // ET calendar date (server)
  editable: boolean   // false until the prop_costs migration has run
}) {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()
  const s = useMemo(() => businessSummary(accounts, costs, payouts, today), [accounts, costs, payouts, today])
  const byId = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])
  const stillBilling = useMemo(() => new Set(s.stillBilling.map(c => c.id)), [s.stillBilling])
  const points: Point[] = useMemo(() => s.timeline.map(p => ({ ...p, t: Date.parse(`${p.date}T12:00:00Z`) })), [s.timeline])
  const end = points[points.length - 1]
  const maxCategory = s.byCategory[0]?.spent ?? 0
  const missingCost = s.accounts.filter(r => r.id && r.costs === 0).length

  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const costsRef = useRef<HTMLElement>(null)

  const suggested = (category: CostCategory) => {
    const amt = lastAmount(costs, category)
    return amt != null ? String(amt) : ''
  }

  function open(d: Partial<Draft>) {
    const category = d.category ?? 'evaluation'
    setDraft({
      id: null, category, account_id: '', label: '', amount: suggested(category), spent_on: today,
      monthly: false, ends_on: '', notes: '', ...d,
    })
    setError('')
    setConfirmDelete(null)
    requestAnimationFrame(() => costsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  // From an account row: its evaluation fee or activation, dated when the account
  // was added to the journal (close to when it was bought; change it if not).
  function addFor(a: BusinessAccount) {
    const category: CostCategory = a.kind === 'performance' ? 'activation' : 'evaluation'
    const added = a.created_at.slice(0, 10)
    open({ category, account_id: a.id, spent_on: added <= today ? added : today })
  }

  function edit(c: PropCost) {
    open({
      id: c.id, category: c.category, account_id: c.account_id ?? '', label: c.label ?? '', amount: String(c.amount),
      spent_on: c.spent_on, monthly: c.repeats === 'monthly', ends_on: c.ends_on ?? '', notes: c.notes ?? '',
    })
  }

  // Changing "What" on a new cost swaps in that category's usual amount, unless
  // you've typed your own.
  function setCategory(category: CostCategory) {
    setDraft(d => d && ({
      ...d, category,
      amount: !d.id && (d.amount === '' || d.amount === suggested(d.category)) ? suggested(category) : d.amount,
    }))
  }

  async function save() {
    if (!draft) return
    const amount = Number(draft.amount.replace(/[$,\s]/g, ''))
    if (!Number.isFinite(amount) || amount <= 0 || amount >= 100000) { setError('Enter what was charged, e.g. 35 or 130.00'); return }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.spent_on)) { setError('Pick the date it was charged'); return }
    if (draft.monthly && draft.ends_on && draft.ends_on < draft.spent_on) { setError('The end date is before the first charge'); return }
    const row = {
      category: draft.category,
      account_id: draft.account_id || null,
      label: draft.label.trim().slice(0, 80) || null,
      amount: Math.round(amount * 100) / 100,
      spent_on: draft.spent_on,
      repeats: draft.monthly ? 'monthly' : 'once',
      ends_on: draft.monthly && draft.ends_on ? draft.ends_on : null,
      notes: draft.notes.trim().slice(0, 500) || null,
    }
    setBusy(true); setError('')
    const { error: err } = draft.id
      ? await supabase.from('prop_costs').update(row).eq('id', draft.id)
      : await supabase.from('prop_costs').insert(row)
    setBusy(false)
    if (err) { setError(err.message); return }
    setDraft(null)
    router.refresh()
  }

  async function remove(id: string) {
    setConfirmDelete(null); setError('')
    const { error: err } = await supabase.from('prop_costs').delete().eq('id', id)
    if (err) setError(err.message)
    router.refresh()
  }

  const accountOptions = [...accounts].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const sortedCosts = [...costs].sort((a, b) => b.spent_on.localeCompare(a.spent_on) || a.id.localeCompare(b.id))

  return (
    <div className="space-y-6">
      {editable && costs.length === 0 && (
        <div className="rounded-xl p-5 flex flex-wrap items-center justify-between gap-4" style={{ background: 'rgba(79,143,247,0.08)', border: `1px solid ${SERIES}` }}>
          <div className="text-sm space-y-1 max-w-2xl">
            <p className="font-semibold">Is the prop business making money?</p>
            <p style={muted}>
              Record what each account cost (evaluation fee, activation, resets) and your subscriptions (SyncFutures, market data).
              Your payouts already count, so this page then shows the real profit or loss and what each funded account cost you.
            </p>
          </div>
          <button onClick={() => open({})} className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold"
            style={{ background: SERIES, color: '#000' }}>
            <Plus size={14} /> Add a cost
          </button>
        </div>
      )}

      {/* Headline */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="rounded-xl p-5 sm:col-span-2" style={card}>
          <p className="text-sm" style={muted}>Net business P&amp;L</p>
          <p className="text-5xl font-semibold mt-1" style={{ color: pnlColor(s.net) }}>{signed(s.net)}</p>
          <p className="text-xs mt-2" style={muted}>
            {s.charges === 0
              ? 'Payouts only so far: no costs recorded yet.'
              : `Payouts minus everything spent, since ${dayLabel(s.since!, { year: 'numeric' })}.`}
          </p>
        </div>
        <Tile label="Spent" value={money(s.spent)} note={plural(s.charges, 'charge')} />
        <Tile label="Payouts" value={money(s.paidOut)}
          note={`${plural(s.payoutsEarned, 'payout')} approved or paid${s.pending ? ` · ${money(s.pending)} requested` : ''}`} />
        <Tile label="Cost per funded account" value={s.costPerFunded != null && s.charges > 0 ? money(s.costPerFunded) : '—'}
          note={!s.funded ? 'No funded account yet'
            : s.charges === 0 ? 'Record costs to see this'
            : `Everything spent ÷ ${plural(s.funded, 'funded account')} (from ${plural(s.evaluations, 'evaluation')})`} />
      </div>

      {/* Running total */}
      {points.length > 1 && end && (
        <section className="rounded-xl p-6" style={card}>
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
            <h3 className="text-sm font-semibold">Business P&amp;L over time</h3>
            <span className="text-xs" style={muted}>Running total of payouts minus costs · by month below</span>
          </div>
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={points} margin={{ top: 8, right: 84, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="#262626" />
              <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} minTickGap={48}
                tickFormatter={t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}
                tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} width={64} tickFormatter={axisMoney} />
              <ReferenceLine y={0} stroke="#6b7280" />
              <Tooltip cursor={{ stroke: '#6b7280', strokeWidth: 1 }} isAnimationActive={false}
                content={({ active, payload }) => (active ? <TimelineTip point={payload?.[0]?.payload as Point | undefined} /> : null)} />
              <Area type="stepAfter" dataKey="total" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
                fill={SERIES} fillOpacity={0.1} baseValue={0} dot={false} isAnimationActive={false}
                activeDot={{ r: 4, fill: SERIES, stroke: SURFACE, strokeWidth: 2 }} />
              <ReferenceDot x={end.t} y={end.total} r={4} fill={SERIES} stroke={SURFACE} strokeWidth={2} ifOverflow="visible"
                label={{ value: signed(end.total), position: 'right', fill: '#f5f5f5', fontSize: 12 }} />
            </AreaChart>
          </ResponsiveContainer>
        </section>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Where the money goes: ranked bars, one hue, value at the tip */}
        <section className="rounded-xl p-6" style={card}>
          <h3 className="text-sm font-semibold mb-4">Where the money goes</h3>
          {s.byCategory.length === 0 ? (
            <p className="text-sm" style={muted}>No costs recorded yet.</p>
          ) : (
            <ul className="space-y-4">
              {s.byCategory.map(c => (
                <li key={c.category} className="text-sm" title={`${CATEGORY_LABEL[c.category]}: ${money(c.spent)} over ${plural(c.charges, 'charge')}`}>
                  <div className="flex items-baseline justify-between gap-2 mb-1.5">
                    <span>{CATEGORY_LABEL[c.category]}</span>
                    <span className="text-xs" style={muted}>{plural(c.charges, 'charge')}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="h-3 shrink-0" style={{ width: `${Math.max((c.spent / maxCategory) * 72, 1)}%`, background: SERIES, borderRadius: '0 4px 4px 0' }} />
                    <span className="text-xs tabular-nums">{money(c.spent)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* By account */}
        <section className="rounded-xl overflow-hidden xl:col-span-2" style={card}>
          <div className="px-6 py-4 flex flex-wrap items-baseline justify-between gap-2" style={{ borderBottom: '1px solid var(--border)' }}>
            <h3 className="text-sm font-semibold">By account</h3>
            {missingCost > 0 && <span className="text-xs" style={muted}>{plural(missingCost, 'account')} with no cost recorded yet</span>}
          </div>
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-left" style={muted}>
                  <th className="px-6 py-2 font-normal">Account</th>
                  <th className="px-3 py-2 font-normal">Type</th>
                  <th className="px-3 py-2 font-normal">Status</th>
                  <th className="px-3 py-2 font-normal text-right">Spent</th>
                  <th className="px-3 py-2 font-normal text-right">Payouts</th>
                  <th className="px-3 py-2 font-normal text-right">Net</th>
                  {editable && <th className="px-6 py-2"><span className="sr-only">Add a cost</span></th>}
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {s.accounts.map(r => {
                  const a = r.id ? byId.get(r.id) : undefined
                  return (
                    <tr key={r.id ?? 'none'} style={{ borderTop: '1px solid var(--border)' }}>
                      <td className="px-6 py-2.5 font-medium whitespace-nowrap">{r.name}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap" style={muted}>{r.kind ? KIND_LABEL[r.kind] : 'Subscriptions & other'}</td>
                      <td className="px-3 py-2.5 capitalize" style={{ color: r.status === 'active' ? 'var(--green)' : 'var(--text-muted)' }}>{r.status ?? ''}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {r.costs === 0 ? <span style={muted}>Not recorded</span> : money(r.spent)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {r.paidOut ? money(r.paidOut) : <span style={muted}>—</span>}
                        {r.pending > 0 && <span className="block text-xs" style={muted}>+{money(r.pending)} requested</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap font-semibold" style={{ color: pnlColor(r.net) }}>{signed(r.net)}</td>
                      {editable && (
                        <td className="px-6 py-2.5 text-right whitespace-nowrap">
                          {a && (
                            <button onClick={() => addFor(a)} className="text-xs px-2 py-1 rounded"
                              style={r.costs === 0 ? { color: SERIES, border: `1px solid ${SERIES}` } : { color: 'var(--text-muted)' }}>
                              {r.costs === 0 ? 'Add cost' : '+ Cost'}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  )
                })}
                {s.accounts.length === 0 && (
                  <tr><td colSpan={7} className="px-6 py-4" style={muted}>No accounts yet: add them in Settings.</td></tr>
                )}
              </tbody>
              {s.accounts.length > 0 && (
                <tfoot className="tabular-nums">
                  <tr style={{ borderTop: '1px solid var(--border)' }}>
                    <td className="px-6 py-2.5 font-semibold" colSpan={3}>Total</td>
                    <td className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">{money(s.spent)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">{money(s.paidOut)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold whitespace-nowrap" style={{ color: pnlColor(s.net) }}>{signed(s.net)}</td>
                    {editable && <td />}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>
      </div>

      {/* Costs: the list, and the form to add or change one */}
      <section ref={costsRef} className="rounded-xl overflow-hidden scroll-mt-4" style={card}>
        <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--border)' }}>
          <h3 className="text-sm font-semibold">Costs</h3>
          {editable && !draft && (
            <button onClick={() => open({})} className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg" style={{ color: SERIES, border: `1px solid ${SERIES}` }}>
              <Plus size={12} /> Add a cost
            </button>
          )}
        </div>

        {draft && (
          <div className="px-6 py-5 space-y-4" style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg)' }}>
            <p className="text-sm font-semibold">{draft.id ? 'Edit cost' : 'New cost'}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
              <label className="space-y-1" htmlFor="cost-category">
                <span className="block text-xs" style={muted}>What</span>
                <select id="cost-category" value={draft.category} onChange={e => setCategory(e.target.value as CostCategory)}
                  className="w-full px-3 py-2 rounded-lg" style={inputStyle}>
                  {COST_CATEGORIES.map(c => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
                </select>
              </label>
              <label className="space-y-1" htmlFor="cost-account">
                <span className="block text-xs" style={muted}>Account</span>
                <select id="cost-account" value={draft.account_id} onChange={e => setDraft({ ...draft, account_id: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg" style={inputStyle}>
                  <option value="">Not tied to an account</option>
                  {accountOptions.map(a => <option key={a.id} value={a.id}>{a.name} ({a.status})</option>)}
                </select>
              </label>
              <label className="space-y-1" htmlFor="cost-amount">
                <span className="block text-xs" style={muted}>Amount ($)</span>
                <input id="cost-amount" inputMode="decimal" value={draft.amount} placeholder="e.g. 35"
                  onChange={e => setDraft({ ...draft, amount: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg" style={inputStyle} />
              </label>
              <label className="space-y-1" htmlFor="cost-date">
                <span className="block text-xs" style={muted}>{draft.monthly ? 'First charge' : 'Charged on'}</span>
                <input id="cost-date" type="date" value={draft.spent_on} onChange={e => setDraft({ ...draft, spent_on: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg" style={inputStyle} />
              </label>
              <label className="space-y-1 lg:col-span-2" htmlFor="cost-label">
                <span className="block text-xs" style={muted}>Name (optional)</span>
                <input id="cost-label" value={draft.label} maxLength={80} placeholder="e.g. SyncFutures, CME data, Apex 50K"
                  onChange={e => setDraft({ ...draft, label: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg" style={inputStyle} />
              </label>
              <div className="space-y-1">
                <span className="block text-xs" style={muted}>Billing</span>
                <label className="flex items-center gap-2 py-2" htmlFor="cost-monthly">
                  <input id="cost-monthly" type="checkbox" checked={draft.monthly}
                    onChange={e => setDraft({ ...draft, monthly: e.target.checked, ends_on: e.target.checked ? draft.ends_on : '' })} />
                  Bills every month
                </label>
              </div>
              {draft.monthly && (
                <label className="space-y-1" htmlFor="cost-ends">
                  <span className="block text-xs" style={muted}>Until (empty while still billing)</span>
                  <input id="cost-ends" type="date" value={draft.ends_on} min={draft.spent_on} onChange={e => setDraft({ ...draft, ends_on: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg" style={inputStyle} />
                </label>
              )}
              <label className="space-y-1 sm:col-span-2 lg:col-span-4" htmlFor="cost-notes">
                <span className="block text-xs" style={muted}>Notes (optional)</span>
                <input id="cost-notes" value={draft.notes} maxLength={500} placeholder="e.g. 80% off code"
                  onChange={e => setDraft({ ...draft, notes: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg" style={inputStyle} />
              </label>
            </div>
            {error && <p className="text-xs" style={{ color: 'var(--red)' }}>{error}</p>}
            <div className="flex gap-2">
              <button onClick={save} disabled={busy} className="px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50"
                style={{ background: SERIES, color: '#000' }}>
                {busy ? 'Saving…' : draft.id ? 'Save changes' : 'Save cost'}
              </button>
              <button onClick={() => { setDraft(null); setError('') }} className="px-4 py-2 rounded-lg text-sm" style={{ border: '1px solid var(--border)' }}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {error && !draft && <p className="px-6 pt-3 text-xs" style={{ color: 'var(--red)' }}>{error}</p>}

        {sortedCosts.length === 0 ? (
          <p className="px-6 py-6 text-sm" style={muted}>{editable ? 'Nothing recorded yet.' : 'Costs can be recorded once the migration has run.'}</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-left" style={muted}>
                  <th className="px-6 py-2 font-normal">Date</th>
                  <th className="px-3 py-2 font-normal">What</th>
                  <th className="px-3 py-2 font-normal">Account</th>
                  <th className="px-3 py-2 font-normal">Billing</th>
                  <th className="px-3 py-2 font-normal text-right">Amount</th>
                  <th className="px-3 py-2 font-normal text-right">So far</th>
                  {editable && <th className="px-6 py-2"><span className="sr-only">Edit or delete</span></th>}
                </tr>
              </thead>
              <tbody>
                {sortedCosts.map(c => {
                  const acct = c.account_id ? byId.get(c.account_id) : undefined
                  const n = Math.round(chargedSoFar(c, today) / c.amount)
                  return (
                    <tr key={c.id} style={{ borderTop: '1px solid var(--border)' }}>
                      <td className="px-6 py-2.5 whitespace-nowrap tabular-nums">{dayLabel(c.spent_on, { year: 'numeric' })}</td>
                      <td className="px-3 py-2.5">
                        {CATEGORY_LABEL[c.category]}{c.label ? <span style={muted}> · {c.label}</span> : null}
                        {c.notes && <span className="block text-xs" style={muted}>{c.notes}</span>}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap" style={acct ? undefined : muted}>{acct?.name ?? '—'}</td>
                      <td className="px-3 py-2.5">
                        {c.spent_on > today ? <span style={muted}>Starts {dayLabel(c.spent_on)}</span>
                          : c.repeats === 'once' ? 'Once'
                          : <>Monthly · {plural(n, 'charge')}{c.ends_on ? <span style={muted}>, ended {dayLabel(c.ends_on)}</span> : null}</>}
                        {stillBilling.has(c.id) && acct && (
                          <span className="block text-xs" style={{ color: '#facc15' }}>
                            {acct.name} {ENDED[acct.status]}. Still being charged? Edit it and set an end date.
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">{money(c.amount)}{c.repeats === 'monthly' ? <span style={muted}>/mo</span> : null}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">{money(chargedSoFar(c, today))}</td>
                      {editable && (
                        <td className="px-6 py-2.5 text-right whitespace-nowrap">
                          {confirmDelete === c.id ? (
                            <span className="text-xs">
                              Delete?{' '}
                              <button onClick={() => remove(c.id)} className="px-1.5" style={{ color: 'var(--red)' }}>Yes</button>
                              <button onClick={() => setConfirmDelete(null)} className="px-1.5" style={muted}>No</button>
                            </span>
                          ) : (
                            <span className="inline-flex gap-1">
                              <button onClick={() => edit(c)} aria-label={`Edit ${CATEGORY_LABEL[c.category]} on ${c.spent_on}`} className="p-1.5 rounded" style={muted}><Pencil size={13} /></button>
                              <button onClick={() => setConfirmDelete(c.id)} aria-label={`Delete ${CATEGORY_LABEL[c.category]} on ${c.spent_on}`} className="p-1.5 rounded" style={muted}><Trash2 size={13} /></button>
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* By month: the table view of the chart */}
      {s.months.length > 0 && (
        <section className="rounded-xl overflow-hidden" style={card}>
          <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
            <h3 className="text-sm font-semibold">By month</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-xs text-left" style={muted}>
                  <th className="px-6 py-2 font-normal">Month</th>
                  <th className="px-3 py-2 font-normal text-right">Spent</th>
                  <th className="px-3 py-2 font-normal text-right">Payouts</th>
                  <th className="px-3 py-2 font-normal text-right">Net</th>
                  <th className="px-6 py-2 font-normal text-right">Running total</th>
                </tr>
              </thead>
              <tbody>
                {s.months.map(m => (
                  <tr key={m.month} style={{ borderTop: '1px solid var(--border)' }}>
                    <td className="px-6 py-2.5 whitespace-nowrap">{monthLabel(m.month)}</td>
                    <td className="px-3 py-2.5 text-right">{m.spent ? money(m.spent) : <span style={muted}>—</span>}</td>
                    <td className="px-3 py-2.5 text-right">{m.paidOut ? money(m.paidOut) : <span style={muted}>—</span>}</td>
                    <td className="px-3 py-2.5 text-right" style={{ color: pnlColor(m.net) }}>{signed(m.net)}</td>
                    <td className="px-6 py-2.5 text-right font-semibold" style={{ color: pnlColor(m.total) }}>{signed(m.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
