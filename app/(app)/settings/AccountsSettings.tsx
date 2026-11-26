'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, ChevronDown, ChevronRight, Archive } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { Account } from '@/lib/types'
import SettingsClient from './SettingsClient'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const labelStyle = { color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase' as const, letterSpacing: '0.05em' }

// Failed (breached) and closed accounts move into their own collapsed section, so the
// main list is only accounts you still trade. Setting Status back to Active moves one back.
export const isRetired = (status: string) => status === 'failed' || status === 'closed'

// Settings page shell: user identity, an account picker, and "add account".
// The per-account editor (SettingsClient) is keyed by account id so switching
// accounts resets its form state cleanly.
export default function AccountsSettings({ email, userId, accounts, initialId }: {
  email: string
  userId: string
  accounts: Account[]
  initialId: string | null
}) {
  const supabase = createClient()
  const router = useRouter()
  const [selectedId, setSelectedId] = useState(initialId)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const selected = accounts.find(a => a.id === selectedId) ?? accounts[0] ?? null
  const current = accounts.filter(a => !isRetired(a.status))
  const retired = accounts.filter(a => isRetired(a.status))
  // Open when the account being edited is in it, so the highlighted chip is visible.
  const [showRetired, setShowRetired] = useState(() => !!selected && isRetired(selected.status))

  async function addAccount() {
    setAdding(true)
    setError('')
    // New accounts start from the currently selected account's rules (same firm,
    // same personal limits) — rename it and adjust what differs.
    const base = selected
    const { data, error: err } = await supabase.from('accounts').insert({
      user_id: userId,
      name: 'New account',
      kind: 'evaluation',
      status: 'active',
      sort_order: accounts.length,
      starting_balance: base?.starting_balance ?? 50000,
      prop_firm: base?.prop_firm ?? null,
      daily_loss_limit: base?.daily_loss_limit ?? null,
      trailing_drawdown: base?.trailing_drawdown ?? null,
      trailing_locks_at_initial: base?.trailing_locks_at_initial ?? true,
      trailing_lock_offset: base?.trailing_lock_offset ?? 0,
      trailing_mode: base?.trailing_mode ?? 'intraday',
      max_contracts: base?.max_contracts ?? null,
      risk_per_trade_pct: base?.risk_per_trade_pct ?? 1,
      profit_target: base?.kind === 'evaluation' ? base.profit_target : null,
    }).select('id').single()
    setAdding(false)
    if (err || !data) { setError(err?.message ?? 'Could not add the account'); return }
    setSelectedId(data.id)
    router.refresh()
  }

  const chip = (a: Account) => (
    <button key={a.id} onClick={() => setSelectedId(a.id)}
      className="px-3 py-1.5 rounded-lg text-sm"
      style={{
        background: selected?.id === a.id ? 'var(--green)' : 'var(--bg)',
        color: selected?.id === a.id ? '#000' : a.status === 'active' ? 'var(--text)' : 'var(--text-muted)',
        border: '1px solid var(--border)',
      }}>
      {a.name} <span className="text-xs opacity-70">· {a.kind}{a.status !== 'active' ? ` · ${a.status}` : ''}</span>
    </button>
  )

  return (
    <div className="space-y-6">
      <div className="rounded-xl p-6" style={cardStyle}>
        <h3 className="font-semibold mb-4">Login</h3>
        <p style={labelStyle} className="mb-1">Email</p>
        <p className="text-sm">{email}</p>
      </div>

      <div className="rounded-xl p-6" style={cardStyle}>
        <div className="flex items-baseline justify-between mb-3">
          <h3 className="font-semibold">Trading Accounts</h3>
          <button onClick={addAccount} disabled={adding}
            className="flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg disabled:opacity-50"
            style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
            <Plus size={12} /> {adding ? 'Adding…' : 'Add account'}
          </button>
        </div>
        <p className="text-xs mb-3" style={{ color: 'var(--text-muted)' }}>
          Each account has its own rules, risk tracking and limit history. Pick one to edit.
        </p>
        {current.length > 0
          ? <div className="flex flex-wrap gap-2">{current.map(chip)}</div>
          : <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No active accounts — add one above.</p>}
        {retired.length > 0 && (
          <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
            <button type="button" onClick={() => setShowRetired(v => !v)} aria-expanded={showRetired}
              className="flex items-center gap-1.5 text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              {showRetired ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <Archive size={12} /> Failed &amp; closed ({retired.length})
            </button>
            {showRetired && (
              <>
                <p className="text-xs mt-2 mb-2" style={{ color: 'var(--text-muted)' }}>
                  Breached or retired accounts. Their trades stay in your history and in “All accounts”. Set Status back to Active to move one back.
                </p>
                <div className="flex flex-wrap gap-2">{retired.map(chip)}</div>
              </>
            )}
          </div>
        )}
        <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
          To move a breached account here, pick it and set Status to Failed (or Closed) below, then save.
        </p>
        {error && <p className="text-xs mt-2" style={{ color: 'var(--red)' }}>{error}</p>}
      </div>

      {selected
        ? <SettingsClient key={selected.id} initial={selected} />
        : <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No accounts yet — add one above.</p>}
    </div>
  )
}
