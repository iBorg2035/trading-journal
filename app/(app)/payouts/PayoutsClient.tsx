'use client'

import { useMemo, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { Banknote, Check, X, Plus, Trash2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { computeAccountStatus, currentTradingDate, type RiskTrade } from '@/lib/risk'
import { computePayoutEligibility, deductedPayouts, payoutRulesFor } from '@/lib/payouts'
import type { Account, Payout, PayoutStatus } from '@/lib/types'

const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const signed = (n: number) => `${n >= 0 ? '+' : '-'}${money(Math.abs(n))}`

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }
const labelCls = 'text-xs uppercase tracking-wider'
const STATUSES: PayoutStatus[] = ['requested', 'approved', 'paid', 'denied']
const STATUS_COLOR: Record<PayoutStatus, string> = { requested: 'var(--yellow)', approved: 'var(--blue)', paid: 'var(--green)', denied: 'var(--red)' }

export default function PayoutsClient({ account, trades, payouts, showName }: {
  account: Account
  trades: RiskTrade[]
  payouts: Payout[]
  showName: boolean
}) {
  const supabase = createClient()
  const router = useRouter()
  // Hydration-safe "today" (browser clock), same pattern as the Risk page.
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false)

  const status = useMemo(() => computeAccountStatus(
    trades, account, mounted ? new Date() : new Date(0),
    deductedPayouts(payouts).map(p => ({ date: p.requested_on, amount: p.amount })),
  ), [trades, account, payouts, mounted])
  const rules = payoutRulesFor(account)
  const elig = useMemo(
    () => (rules ? computePayoutEligibility(rules, trades, payouts, status.balance) : null),
    [rules, trades, payouts, status.balance],
  )

  const [date, setDate] = useState('')
  const [amount, setAmount] = useState('')
  const [newStatus, setNewStatus] = useState<PayoutStatus>('requested')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  async function addPayout() {
    const amt = parseFloat(amount)
    const day = date || currentTradingDate(new Date())
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter the payout amount'); return }
    setBusy(true); setError('')
    const { error: err } = await supabase.from('payouts').insert({
      account_id: account.id, requested_on: day, amount: amt, status: newStatus,
      paid_on: newStatus === 'paid' ? day : null, notes: notes.trim() || null,
    })
    setBusy(false)
    if (err) { setError(err.message); return }
    setAmount(''); setNotes(''); setDate('')
    router.refresh()
  }

  async function update(id: string, patch: Partial<Payout>) {
    setError('')
    const { error: err } = await supabase.from('payouts').update(patch).eq('id', id)
    if (err) setError(err.message)
    router.refresh()
  }

  async function remove(id: string) {
    setConfirmDelete(null)
    const { error: err } = await supabase.from('payouts').delete().eq('id', id)
    if (err) setError(err.message)
    router.refresh()
  }

  const paidCount = payouts.filter(p => p.status === 'paid').length

  return (
    <section className="space-y-6">
      {showName && (
        <div className="flex items-baseline gap-4">
          <h2 className="text-lg font-semibold">{account.name}</h2>
          <span className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{account.prop_firm}</span>
        </div>
      )}

      {/* Balance after payouts */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="rounded-xl p-5" style={cardStyle}>
          <p className={`${labelCls} mb-1`} style={{ color: 'var(--text-muted)' }}>Balance</p>
          <p className="text-2xl font-semibold">{money(status.balance)}</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>After payouts</p>
        </div>
        <div className="rounded-xl p-5" style={cardStyle}>
          <p className={`${labelCls} mb-1`} style={{ color: 'var(--text-muted)' }}>Trading P&amp;L</p>
          <p className="text-2xl font-semibold" style={{ color: status.totalPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{signed(status.totalPnl)}</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Lifetime, from {money(status.startingBalance)}</p>
        </div>
        <div className="rounded-xl p-5" style={cardStyle}>
          <p className={`${labelCls} mb-1`} style={{ color: 'var(--text-muted)' }}>Paid Out</p>
          <p className="text-2xl font-semibold">{money(status.totalPayouts)}</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
            {deductedPayouts(payouts).length} payout{deductedPayouts(payouts).length === 1 ? '' : 's'} · {paidCount} received
          </p>
        </div>
        <div className="rounded-xl p-5" style={cardStyle}>
          <p className={`${labelCls} mb-1`} style={{ color: 'var(--text-muted)' }}>Drawdown Cushion</p>
          <p className="text-2xl font-semibold" style={{ color: status.cushionPct > 0.5 ? 'var(--green)' : status.cushionPct > 0.25 ? 'var(--yellow)' : 'var(--red)' }}>
            {status.hasTrailing ? money(status.cushion) : '—'}
          </p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
            {status.hasTrailing ? `Floor ${money(status.drawdownFloor)}${status.trailingLocked ? ' (locked)' : ''}` : 'No trailing drawdown set'}
          </p>
        </div>
      </div>

      {/* Eligibility for the next payout */}
      {elig && rules ? (
        <div className="rounded-xl p-6" style={cardStyle}>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <h3 className="text-sm font-semibold flex items-center gap-2"><Banknote size={15} /> Payout #{elig.payoutNumber} eligibility</h3>
            <span className="text-xs px-2 py-1 rounded-full font-semibold" style={elig.eligible
              ? { background: 'color-mix(in srgb, var(--green) 12%, transparent)', color: 'var(--green)' }
              : { background: 'color-mix(in srgb, var(--red) 12%, transparent)', color: 'var(--red)' }}>
              {elig.eligible ? 'ELIGIBLE' : 'NOT YET'}
            </span>
          </div>
          <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>
            {elig.since ? `Counting trading days after your last payout (${elig.since}).` : 'Counting from the start of the account.'}{' '}
            Profit in this window {signed(elig.windowProfit)}.
          </p>
          <ul className="space-y-2">
            {elig.checks.map(c => (
              <li key={c.name} className="flex items-start gap-2 text-sm">
                {c.ok
                  ? <Check size={16} className="shrink-0 mt-0.5" style={{ color: 'var(--green)' }} />
                  : <X size={16} className="shrink-0 mt-0.5" style={{ color: 'var(--red)' }} />}
                <span>
                  <span className="font-medium">{c.name}</span>
                  <span style={{ color: 'var(--text-muted)' }}> · {c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-sm mt-4">
            {elig.eligible
              ? <>You can request up to <span className="font-semibold" style={{ color: 'var(--green)' }}>{money(elig.maxRequest)}</span>
                {elig.payoutNumber === 1 && rules.firstPayoutCap ? ` (first-payout cap ${money(rules.firstPayoutCap)})` : ''}.</>
              : <span style={{ color: 'var(--text-muted)' }}>Fix the red items above before requesting.</span>}
          </p>
          <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
            Rules from the {rules.label} Payout tab on the Apex dashboard. Apex also checks your live Tradovate balance and open
            positions, and caps later payouts differently. Its dashboard is the final word.
          </p>
        </div>
      ) : (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          No payout rules on file for {account.prop_firm ?? 'this account'}. Payouts still come off the balance.
        </p>
      )}

      {/* Log a payout */}
      <div className="rounded-xl p-6" style={cardStyle}>
        <h3 className="text-sm font-semibold mb-1">Log a payout</h3>
        <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>
          Requested, approved and paid payouts come off the balance on the day you requested them. Mark it denied if Apex
          rejects it and the money goes back.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label className={`block ${labelCls}`} style={{ color: 'var(--text-muted)' }}>Requested on</label>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} className="px-3 py-2 text-sm rounded-lg" style={inputStyle} />
          </div>
          <div className="space-y-1">
            <label className={`block ${labelCls}`} style={{ color: 'var(--text-muted)' }}>Amount</label>
            <input type="number" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)}
              placeholder={elig?.maxRequest ? String(elig.maxRequest) : '1500'} className="px-3 py-2 text-sm w-32 rounded-lg" style={inputStyle} />
          </div>
          <div className="space-y-1">
            <label className={`block ${labelCls}`} style={{ color: 'var(--text-muted)' }}>Status</label>
            <select value={newStatus} onChange={e => setNewStatus(e.target.value as PayoutStatus)} className="px-3 py-2 text-sm rounded-lg" style={inputStyle}>
              {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="space-y-1 flex-1 min-w-48">
            <label className={`block ${labelCls}`} style={{ color: 'var(--text-muted)' }}>Notes</label>
            <input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Ticket #, method…" className="w-full px-3 py-2 text-sm rounded-lg" style={inputStyle} />
          </div>
          <button onClick={addPayout} disabled={busy}
            className="flex items-center gap-1 px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50"
            style={{ background: 'var(--accent)', color: '#000' }}>
            <Plus size={14} /> {busy ? 'Saving…' : 'Add'}
          </button>
        </div>
        {error && <p className="text-xs mt-2" style={{ color: 'var(--red)' }}>{error}</p>}
      </div>

      {/* History */}
      <div className="rounded-xl p-6" style={cardStyle}>
        <h3 className="text-sm font-semibold mb-4">Payout history</h3>
        {payouts.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No payouts logged yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left" style={{ color: 'var(--text-muted)' }}>
                  <th className={`${labelCls} pb-2 font-normal`}>Requested</th>
                  <th className={`${labelCls} pb-2 font-normal text-right`}>Amount</th>
                  <th className={`${labelCls} pb-2 font-normal`}>Status</th>
                  <th className={`${labelCls} pb-2 font-normal`}>Paid on</th>
                  <th className={`${labelCls} pb-2 font-normal`}>Notes</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {payouts.map(p => (
                  <tr key={p.id} style={{ borderTop: '1px solid var(--border)' }}>
                    <td className="py-2 pr-3">{p.requested_on}</td>
                    <td className="py-2 pr-3 text-right font-semibold" style={{ textDecoration: p.status === 'denied' ? 'line-through' : undefined }}>{money(p.amount)}</td>
                    <td className="py-2 pr-3">
                      <select value={p.status}
                        onChange={e => {
                          const s = e.target.value as PayoutStatus
                          update(p.id, { status: s, paid_on: s === 'paid' ? (p.paid_on ?? currentTradingDate(new Date())) : p.paid_on })
                        }}
                        className="px-2 py-1 text-xs rounded font-semibold" style={{ ...inputStyle, color: STATUS_COLOR[p.status] }}>
                        {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </td>
                    <td className="py-2 pr-3">
                      <input type="date" defaultValue={p.paid_on ?? ''} onBlur={e => { if ((e.target.value || null) !== p.paid_on) update(p.id, { paid_on: e.target.value || null }) }}
                        className="px-2 py-1 text-xs rounded" style={inputStyle} />
                    </td>
                    <td className="py-2 pr-3" style={{ color: 'var(--text-muted)' }}>{p.notes}</td>
                    <td className="py-2 text-right whitespace-nowrap">
                      {confirmDelete === p.id ? (
                        <>
                          <button onClick={() => remove(p.id)} className="text-xs px-2 py-1 rounded" style={{ color: 'var(--red)' }}>Delete</button>
                          <button onClick={() => setConfirmDelete(null)} className="text-xs px-2 py-1 rounded" style={{ color: 'var(--text-muted)' }}>Cancel</button>
                        </>
                      ) : (
                        <button onClick={() => setConfirmDelete(p.id)} aria-label="Delete payout" style={{ color: 'var(--text-muted)' }}><Trash2 size={14} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
