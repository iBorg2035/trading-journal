'use client'

import { useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus, Trash2, AlertTriangle, Check } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import NotesField from '@/components/NotesField'
import { tradingDate } from '@/lib/risk'
import { FREQUENT_COUNT, FREQUENT_WINDOW_DAYS, LIMIT_LABELS, PERSONAL_LIMITS, formatLimit, isLoosening } from '@/lib/limits'
import type { Account, PretradeItem, Rule, SettingsHistoryRow } from '@/lib/types'

interface Props {
  userId: string
  accounts: Account[]
  planText: string
  planUpdatedAt: string | null
  pretradeItems: PretradeItem[]
  rules: Rule[]
  history: SettingsHistoryRow[]
  trades: { date: string; time: string | null; created_at: string; net_pnl: number | null; account_id: string | null }[]
  frequentCutoff: string // first trading date inside the FREQUENT_WINDOW_DAYS window (computed on the server)
  children?: ReactNode // "Rules the journal checks" (PlanRulesCard), after the checklist and daily rules
}

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }

// Add / delete list for the pre-trade checklist and the daily rules — same shape,
// different table.
function ItemList({ table, userId, initial, placeholder, empty }: {
  table: 'pretrade_checks' | 'rules'
  userId: string
  initial: { id: string; name: string; sort_order: number }[]
  placeholder: string
  empty: string
}) {
  const supabase = createClient()
  const [items, setItems] = useState(initial)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')

  async function add() {
    const name = draft.trim()
    if (!name) return
    const sort = items.reduce((m, i) => Math.max(m, i.sort_order), -1) + 1
    const { data, error: err } = await supabase.from(table).insert({ user_id: userId, name, sort_order: sort }).select().single()
    if (err || !data) { setError(err?.message ?? 'Could not add'); return }
    setItems(i => [...i, data])
    setDraft('')
    setError('')
  }

  async function remove(id: string) {
    const { error: err } = await supabase.from(table).delete().eq('id', id)
    if (err) { setError(err.message); return }
    setItems(i => i.filter(x => x.id !== id))
  }

  return (
    <div>
      {items.length === 0 && <p className="text-sm mb-3" style={{ color: 'var(--text-muted)' }}>{empty}</p>}
      <div className="space-y-1.5 mb-3">
        {items.map(item => (
          <div key={item.id} className="flex items-center gap-3 group rounded-lg px-3 py-2" style={{ background: 'var(--bg)' }}>
            <Check size={13} style={{ color: 'var(--green)' }} className="shrink-0" />
            <span className="text-sm flex-1">{item.name}</span>
            <button onClick={() => remove(item.id)} title="Delete" aria-label={`Delete ${item.name}`}
              className="opacity-0 group-hover:opacity-100 transition-opacity p-1" style={{ color: 'var(--text-muted)' }}>
              <Trash2 size={13} />
            </button>
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <input value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()}
          placeholder={placeholder} className="flex-1 px-3 py-2 text-sm" style={inputStyle} />
        <button onClick={add} aria-label="Add" className="px-3 py-2 rounded-lg" style={{ background: 'var(--accent)', color: '#000' }}><Plus size={16} /></button>
      </div>
      {error && <p className="text-xs mt-2" style={{ color: 'var(--red)' }}>{error}</p>}
    </div>
  )
}

export default function PlanClient({ userId, accounts, planText, planUpdatedAt, pretradeItems, rules, history, trades, frequentCutoff, children }: Props) {
  const supabase = createClient()
  const router = useRouter()
  const [plan, setPlan] = useState(planText)
  const [savedPlan, setSavedPlan] = useState(planText)
  const [planSaving, setPlanSaving] = useState(false)
  const [planError, setPlanError] = useState('')
  const [planSavedAt, setPlanSavedAt] = useState(planUpdatedAt)

  async function savePlan() {
    setPlanSaving(true)
    setPlanError('')
    const now = new Date().toISOString()
    const { error } = await supabase.from('trading_plan').upsert({ user_id: userId, plan_text: plan, updated_at: now }, { onConflict: 'user_id' })
    setPlanSaving(false)
    if (error) { setPlanError('Could not save your plan — please retry'); return }
    setSavedPlan(plan)
    setPlanSavedAt(now)
  }

  async function cancelPending(accountId: string) {
    const { error } = await supabase.from('accounts').update({ pending_changes: null, change_reason: 'Cancelled scheduled change' }).eq('id', accountId)
    if (!error) router.refresh()
  }
  const accountName = (id: string | null) => accounts.find(a => a.id === id)?.name ?? '—'
  const multi = accounts.length > 1

  // Realized P&L on the change's trading day BEFORE the change was made.
  const dayPnlBefore = useMemo(() => {
    return (row: SettingsHistoryRow) => trades
      .filter(t => t.account_id === row.account_id && tradingDate(t.date, t.time) === row.trading_date && t.created_at <= row.changed_at)
      .reduce((s, t) => s + (t.net_pnl ?? 0), 0)
  }, [trades])

  // Personal limits changed FREQUENT_COUNT+ times in the last FREQUENT_WINDOW_DAYS days.
  const frequent = useMemo(() => {
    return accounts.flatMap(a => PERSONAL_LIMITS.map(f => ({
      account: a.name,
      field: f,
      count: history.filter(h => h.account_id === a.id && h.field === f && h.status !== 'cancelled' && h.trading_date >= frequentCutoff).length,
    }))).filter(x => x.count >= FREQUENT_COUNT)
  }, [history, frequentCutoff, accounts])

  const sbOf = (id: string | null) => accounts.find(a => a.id === id)?.starting_balance ?? 50000

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Current limits — one card per account in view */}
      {accounts.length === 0 && (
        <div className="rounded-xl p-6 text-sm" style={{ ...cardStyle, color: 'var(--text-muted)' }}>No accounts yet — add one in <Link href="/settings" className="underline">Settings</Link>.</div>
      )}
      {accounts.map(account => {
        const pending = account.pending_changes && account.pending_effective_date ? account.pending_changes : null
        const sb = account.starting_balance
        return (
          <div key={account.id} className="rounded-xl p-6" style={cardStyle}>
            <div className="flex items-baseline justify-between mb-4">
              <h3 className="font-semibold">{multi ? account.name : 'Current Limits'} <span className="text-xs font-normal uppercase tracking-wider ml-2" style={{ color: 'var(--text-muted)' }}>{account.kind}</span></h3>
              <Link href="/settings" className="text-xs underline" style={{ color: 'var(--text-muted)' }}>Change in Settings</Link>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { label: 'Daily loss limit', value: formatLimit('daily_loss_limit', account.daily_loss_limit) },
                { label: 'Risk per trade', value: formatLimit('risk_per_trade_pct', account.risk_per_trade_pct, sb) },
                { label: 'Max contracts', value: formatLimit('max_contracts', account.max_contracts) },
                { label: 'Account', value: account.prop_firm ?? formatLimit('starting_balance', sb) },
              ].map(c => (
                <div key={c.label}>
                  <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{c.label}</p>
                  <p className="text-lg font-semibold">{c.value}</p>
                </div>
              ))}
            </div>
            {pending && (
              <div className="mt-4 rounded-lg px-4 py-3 text-sm space-y-1" style={{ background: 'color-mix(in srgb, var(--yellow) 8%, transparent)', border: '1px solid var(--yellow)' }}>
                <p className="font-semibold">Scheduled for {account.pending_effective_date}</p>
                {Object.entries(pending).map(([f, v]) => (
                  <p key={f} style={{ color: 'var(--text-muted)' }}>{LIMIT_LABELS[f] ?? f} → <span style={{ color: 'var(--text)' }}>{formatLimit(f, v, sb)}</span></p>
                ))}
                <button onClick={() => cancelPending(account.id)} className="text-xs underline" style={{ color: 'var(--text-muted)' }}>Cancel scheduled change</button>
              </div>
            )}
          </div>
        )
      })}
      <p className="text-xs -mt-3" style={{ color: 'var(--text-muted)' }}>
        Raising a limit takes effect the next trading day (after 6pm ET counts as the next day); lowering one applies immediately.
      </p>

      {/* Written plan */}
      <div className="rounded-xl p-6" style={cardStyle}>
        <div className="flex items-baseline justify-between mb-1">
          <h3 className="font-semibold">My Trading Plan</h3>
          {planSavedAt && <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Saved {new Date(planSavedAt).toLocaleDateString('en-US', { timeZone: 'America/New_York' })}</span>}
        </div>
        <p className="text-xs mb-3" style={{ color: 'var(--text-muted)' }}>What you trade, when, your setups, and what makes you stop. Tables pasted from a website or spreadsheet keep their columns.</p>
        <NotesField value={plan} onChange={setPlan} rows={12}
          placeholder={'e.g.\n- Instrument: MNQ only, London + NY AM sessions\n- Setups: 15m/5m FVG entries, liquidity sweeps\n- Risk: $250 per trade, stop always placed\n- Close any trade still open after 120 minutes\n- Done for the day at -$500'}
          className="w-full px-3 py-2 text-sm resize-none" style={inputStyle} />
        <div className="flex items-center justify-end gap-3 mt-3">
          {planError && <span className="text-sm" style={{ color: 'var(--red)' }}>{planError}</span>}
          {plan !== savedPlan && !planSaving && <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Unsaved changes</span>}
          <button onClick={savePlan} disabled={planSaving || plan === savedPlan}
            className="px-5 py-2 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--accent)', color: '#000' }}>
            {planSaving ? 'Saving...' : 'Save Plan'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Pre-trade checklist */}
        <div className="rounded-xl p-6" style={cardStyle}>
          <h3 className="font-semibold mb-1">Pre-trade Checklist</h3>
          <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Ticked in the trade form for every trade you log. Analytics compares trades that passed every check vs. ones that didn&apos;t.</p>
          <ItemList table="pretrade_checks" userId={userId} initial={pretradeItems}
            placeholder="e.g. Stop placed?" empty="No checks yet — add the questions you must answer YES to before entering." />
        </div>

        {/* Daily rules */}
        <div className="rounded-xl p-6" style={cardStyle}>
          <h3 className="font-semibold mb-1">Daily Rules</h3>
          <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>
            Ticked once per day in the <Link href="/journal" className="underline">Journal</Link>. Analytics compares days you followed every rule vs. days you broke one. Deleting a rule deletes its history.
          </p>
          <ItemList table="rules" userId={userId} initial={rules}
            placeholder="e.g. Done for the day at -$500" empty="No daily rules yet." />
        </div>
      </div>

      {children}

      {/* Limit change history */}
      <div className="rounded-xl p-6" style={cardStyle}>
        <h3 className="font-semibold mb-1">Limit Change History</h3>
        <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Every change to your limits and account rules, recorded automatically.</p>

        {frequent.length > 0 && (
          <div className="mb-4 rounded-lg px-4 py-3 text-sm flex items-start gap-2" style={{ background: 'color-mix(in srgb, var(--yellow) 8%, transparent)', border: '1px solid var(--yellow)' }}>
            <AlertTriangle size={15} style={{ color: 'var(--yellow)' }} className="mt-0.5 shrink-0" />
            <span>
              {frequent.map(f => `${multi ? `${f.account} ` : ''}${LIMIT_LABELS[f.field]} changed ${f.count} times`).join(' · ')} in the last {FREQUENT_WINDOW_DAYS} days.
              Constantly moving your limits makes them meaningless — pick numbers and keep them for a few weeks.
            </span>
          </div>
        )}

        {history.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No changes recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                  {[...(multi ? ['Account'] : []), 'When', 'Limit', 'Change', 'Status', 'Reason'].map(h => (
                    <th key={h} className="py-2 pr-4 text-left text-xs uppercase tracking-wider font-normal" style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {history.map(h => {
                  const loosened = isLoosening(h)
                  const sb = sbOf(h.account_id)
                  const redDay = loosened ? dayPnlBefore(h) : 0
                  return (
                    <tr key={h.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      {multi && <td className="py-2 pr-4 whitespace-nowrap">{accountName(h.account_id)}</td>}
                      <td className="py-2 pr-4 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                        {/* Fixed locale and zone: the server renders in UTC, so the browser's own
                            zone made React redo the whole page (hydration mismatch). */}
                        {new Date(h.changed_at).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET
                      </td>
                      <td className="py-2 pr-4">{LIMIT_LABELS[h.field] ?? h.field}</td>
                      <td className="py-2 pr-4 whitespace-nowrap">
                        {h.status === 'cancelled'
                          ? <>cancelled → {formatLimit(h.field, h.new_value, sb)}</>
                          : <>{formatLimit(h.field, h.old_value, sb)} → <span className="font-semibold">{formatLimit(h.field, h.new_value, sb)}</span></>}
                        {loosened && <span className="ml-2 text-xs" style={{ color: 'var(--yellow)' }}>raised</span>}
                        {loosened && redDay < 0 && (
                          <span className="ml-2 px-1.5 py-0.5 rounded text-xs font-semibold" style={{ background: 'color-mix(in srgb, var(--red) 15%, transparent)', color: 'var(--red)' }}>
                            after a {formatLimit('daily_loss_limit', Math.abs(Math.round(redDay)))} red day
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-4 whitespace-nowrap" style={{ color: h.status === 'scheduled' ? 'var(--yellow)' : 'var(--text-muted)' }}>
                        {h.status === 'scheduled' ? `scheduled for ${h.effective_date}` : h.status}
                      </td>
                      <td className="py-2 pr-4" style={{ color: 'var(--text-muted)' }}>{h.reason ?? ''}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
