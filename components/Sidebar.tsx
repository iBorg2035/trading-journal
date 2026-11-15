'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  LayoutDashboard, Calendar, BarChart2, TrendingUp, PieChart,
  Play, ClipboardCheck, BookOpen, Settings, LogOut, Shield, FlaskConical, Activity, ListChecks, Banknote,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

const nav = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/calendar', label: 'Calendar', icon: Calendar },
  { href: '/trades', label: 'Trades', icon: BarChart2 },
  { href: '/analytics', label: 'Analytics', icon: TrendingUp },
  { href: '/risk', label: 'Risk', icon: Shield },
  { href: '/payouts', label: 'Payouts', icon: Banknote },
  { href: '/plan', label: 'Trading Plan', icon: ListChecks },
  { href: '/portfolio', label: 'Portfolio', icon: PieChart },
  { href: '/replay', label: 'Replay', icon: Play },
  { href: '/backtest', label: 'Backtest', icon: FlaskConical },
  { href: '/edges', label: 'Edges', icon: Activity },
  { href: '/review', label: 'Review', icon: ClipboardCheck },
  { href: '/journal', label: 'Journal', icon: BookOpen },
  { href: '/settings', label: 'Settings', icon: Settings },
]

type SidebarAccount = { id: string; name: string; kind: string; status: string }

const KIND_LABEL: Record<string, string> = { performance: 'PA', evaluation: 'Eval', personal: 'Personal' }

export default function Sidebar({ email, accounts, selection }: { email: string; accounts: SidebarAccount[]; selection: string }) {
  const pathname = usePathname()
  const router = useRouter()
  const supabase = createClient()

  // Scope every page to one account (or all). Stored in a cookie the server reads.
  function selectAccount(id: string) {
    document.cookie = `tj_account=${id}; path=/; max-age=31536000; samesite=lax`
    router.refresh()
  }

  async function signOut() {
    await supabase.auth.signOut()
    router.push('/login')
  }

  return (
    <aside className="flex flex-col h-full" style={{ width: 260, background: 'var(--bg-card)', borderRight: '1px solid var(--border)' }}>
      {/* Logo */}
      <div className="px-5 py-5 flex items-center gap-3" style={{ borderBottom: '1px solid var(--border)' }}>
        <div className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold shrink-0" style={{ background: 'var(--green)', color: '#000' }}>
          TJ
        </div>
        <div>
          <div className="text-xs font-semibold tracking-widest uppercase" style={{ color: 'var(--text-muted)' }}>Trading Journal</div>
        </div>
      </div>

      {/* Account switcher */}
      {accounts.length > 0 && (
        <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--border)' }}>
          <label className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Account</label>
          <select value={selection} onChange={e => selectAccount(e.target.value)}
            className="w-full mt-1 px-2 py-1.5 text-sm rounded-lg"
            style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }}>
            {accounts.length > 1 && <option value="all">All accounts</option>}
            {accounts.map(a => (
              <option key={a.id} value={a.id}>
                {KIND_LABEL[a.kind] ?? a.kind} · {a.name}{a.status !== 'active' ? ` (${a.status})` : ''}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-0.5">
        {nav.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(href + '/')
          return (
            <Link
              key={href}
              href={href}
              className="flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors"
              style={{
                background: active ? 'rgba(74,222,128,0.1)' : 'transparent',
                color: active ? 'var(--green)' : 'var(--text-muted)',
              }}
            >
              <Icon size={16} />
              {label}
            </Link>
          )
        })}
      </nav>

      {/* User */}
      <div className="px-4 py-4" style={{ borderTop: '1px solid var(--border)' }}>
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0" style={{ background: 'var(--green-dim, #16a34a)', color: '#fff' }}>
            {email[0]?.toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>{email}</div>
          </div>
          <button onClick={signOut} aria-label="Sign out" className="p-1.5 rounded-lg transition-colors hover:opacity-70" style={{ color: 'var(--text-muted)' }}>
            <LogOut size={14} />
          </button>
        </div>
      </div>
    </aside>
  )
}
