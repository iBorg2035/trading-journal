'use client'

import { useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import {
  Menu, X, LayoutDashboard, Calendar, BarChart2, TrendingUp, PieChart,
  Play, ClipboardCheck, BookOpen, Settings, LogOut, Shield, FlaskConical, Activity, ListChecks, Banknote, Briefcase, GraduationCap, Percent, FileText,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { confirmLeaveIfDirty } from '@/lib/useLeaveGuard'
import SessionClock from './SessionClock'
import HoverPrefetchLink from './HoverPrefetchLink'
import { setAccountView } from '@/lib/accountCookie'

// owner: pages only the journal's owner has (lib/owner).
const nav: { href: string; label: string; icon: typeof Menu; owner?: boolean }[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/calendar', label: 'Calendar', icon: Calendar },
  { href: '/trades', label: 'Trades', icon: BarChart2 },
  { href: '/analytics', label: 'Analytics', icon: TrendingUp },
  { href: '/risk', label: 'Risk', icon: Shield },
  { href: '/payouts', label: 'Payouts', icon: Banknote },
  { href: '/business', label: 'Business', icon: Briefcase },
  { href: '/plan', label: 'Trading Plan', icon: ListChecks },
  { href: '/portfolio', label: 'Portfolio', icon: PieChart },
  { href: '/replay', label: 'Replay', icon: Play, owner: true },
  { href: '/backtest', label: 'Backtest', icon: FlaskConical },
  { href: '/edges', label: 'Edges', icon: Activity },
  { href: '/ict', label: 'ICT', icon: GraduationCap },
  { href: '/stats', label: 'Stats', icon: Percent, owner: true },
  { href: '/reports', label: 'Reports', icon: FileText, owner: true },
  { href: '/review', label: 'Review', icon: ClipboardCheck },
  { href: '/journal', label: 'Journal', icon: BookOpen },
  { href: '/settings', label: 'Settings', icon: Settings },
]

type SidebarAccount = { id: string; name: string; kind: string; status: string }

const KIND_LABEL: Record<string, string> = { performance: 'PA', evaluation: 'Eval', personal: 'Personal' }
const retired = (status: string) => status === 'failed' || status === 'closed'
const option = (a: SidebarAccount) => (
  <option key={a.id} value={a.id}>
    {KIND_LABEL[a.kind] ?? a.kind} · {a.name}{a.status !== 'active' ? ` (${a.status})` : ''}
  </option>
)

export default function Sidebar({ email, accounts, selection, owner, blockedSessions = [] }: {
  email: string; accounts: SidebarAccount[]; selection: string
  owner: boolean
  blockedSessions?: string[] // Trading Plan: sessions you don't trade (the clock turns red)
}) {
  const pathname = usePathname()
  const router = useRouter()
  const supabase = createClient()
  // Below lg the sidebar is a drawer behind a top-bar menu button. Close it on
  // navigation (adjust-state-during-render, same pattern as Header) so tapping a nav
  // link lands on the page, not the still-open drawer.
  const [open, setOpen] = useState(false)
  const [lastPath, setLastPath] = useState(pathname)
  if (pathname !== lastPath) {
    setLastPath(pathname)
    setOpen(false)
  }

  // Scope every page to one account (or all). Stored in a cookie the server reads.
  function selectAccount(id: string) {
    setAccountView(id)
    router.refresh()
  }

  async function signOut() {
    // Unsaved Journal/Notebook work would be lost — ask first, like a link click.
    if (!confirmLeaveIfDirty()) return
    await supabase.auth.signOut()
    router.push('/login')
  }

  return (
    <>
    {/* Phone/tablet top bar (hidden at lg+, where the sidebar is always visible). */}
    <div className="lg:hidden shrink-0 h-14 flex items-center justify-between px-4" style={{ background: 'var(--bg-card)', borderBottom: '1px solid var(--border)' }}>
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold shrink-0" style={{ background: 'var(--accent)', color: '#000' }}>
          TJ
        </div>
        <div className="text-xs font-semibold tracking-widest uppercase" style={{ color: 'var(--text-muted)' }}>Trading Journal</div>
      </div>
      <div className="flex-1 min-w-0 flex justify-end px-2"><SessionClock blocked={blockedSessions} compact /></div>
      <button onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open} className="p-2 rounded-lg" style={{ color: 'var(--text)' }}>
        <Menu size={20} />
      </button>
    </div>
    {open && <div className="lg:hidden fixed inset-0 z-40" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={() => setOpen(false)} aria-hidden="true" />}
    {/* lg+: unchanged static column. Below lg: hidden until opened, then a fixed drawer. */}
    <aside className={`${open ? 'fixed inset-y-0 left-0 z-50 flex' : 'hidden'} lg:static lg:z-auto lg:flex flex-col h-full max-w-[85vw]`} style={{ width: 260, background: 'var(--bg-card)', borderRight: '1px solid var(--border)' }}>
      {open && (
        <button onClick={() => setOpen(false)} aria-label="Close menu" className="lg:hidden absolute top-4 right-3 p-2 rounded-lg" style={{ color: 'var(--text-muted)' }}>
          <X size={18} />
        </button>
      )}
      {/* Logo */}
      <div className="px-5 py-5 flex items-center gap-3" style={{ borderBottom: '1px solid var(--border)' }}>
        <div className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold shrink-0" style={{ background: 'var(--accent)', color: '#000' }}>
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
            {accounts.filter(a => !retired(a.status)).map(option)}
            {/* Last, so the existing options keep their positions (automation picks
                accounts here). Copy-traded fills counted once — lib/copies. */}
            {accounts.length > 1 && <option value="lead">All accounts · copies once</option>}
            {/* Failed (breached) and closed accounts, still viewable, kept out of the way. */}
            {accounts.some(a => retired(a.status)) && (
              <optgroup label="Failed & closed">{accounts.filter(a => retired(a.status)).map(option)}</optgroup>
            )}
          </select>
        </div>
      )}

      {/* Market session right now (ET) — red in a session the Trading Plan rules out. */}
      <div className="px-4 py-3 min-h-[68px]" style={{ borderBottom: '1px solid var(--border)' }}>
        <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>Market</p>
        <SessionClock blocked={blockedSessions} />
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-0.5">
        {nav.filter(n => owner || !n.owner).map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(href + '/')
          return (
            // Prefetched on hover/focus only — not all 16 routes on every page load.
            <HoverPrefetchLink
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              className="flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors"
              style={{
                background: active ? 'color-mix(in srgb, var(--accent) 10%, transparent)' : 'transparent',
                color: active ? 'var(--accent)' : 'var(--text-muted)',
              }}
            >
              <Icon size={16} />
              {label}
            </HoverPrefetchLink>
          )
        })}
      </nav>

      {/* User */}
      <div className="px-4 py-4" style={{ borderTop: '1px solid var(--border)' }}>
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0" style={{ background: 'var(--accent)', color: '#000' }}>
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
    </>
  )
}
