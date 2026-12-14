'use client'

import { useRouter } from 'next/navigation'
import { Archive } from 'lucide-react'
import { setAccountView } from '@/lib/accountCookie'

const WHAT: Record<string, string> = { failed: 'a failed account', closed: 'a closed account', passed: 'a passed account' }

// The sidebar view sticks (a cookie), so an account that failed weeks ago can stay
// selected and every page quietly shows old numbers. Say so, with one click back to
// the live accounts.
export default function InactiveAccountAlert({ account, active }: {
  account: { name: string; status: string }
  active: { id: string; name: string }[]
}) {
  const router = useRouter()
  const go = (id: string) => { setAccountView(id); router.refresh() }
  const btn = 'px-2.5 py-1 rounded-md text-xs font-medium hover:opacity-90'
  const btnStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }
  return (
    <div className="shrink-0 px-4 lg:px-8 pt-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg px-4 py-2.5 text-sm"
        style={{ background: 'rgba(148,163,184,0.08)', border: '1px solid var(--border)' }}>
        <Archive size={16} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
        <span>
          You&apos;re viewing <strong>{account.name}</strong>, {WHAT[account.status] ?? `a ${account.status} account`}.
          {active.length > 0 ? ' Every page shows its old numbers.' : ''}
        </span>
        {active.length > 0 && (
          <span className="flex flex-wrap gap-2">
            {active.map(a => (
              <button key={a.id} type="button" onClick={() => go(a.id)} className={btn} style={btnStyle}>View {a.name}</button>
            ))}
            {active.length > 1 && (
              <button type="button" onClick={() => go('lead')} className={btn} style={btnStyle}>All accounts · copies once</button>
            )}
          </span>
        )}
      </div>
    </div>
  )
}
