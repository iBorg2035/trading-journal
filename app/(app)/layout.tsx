import { Suspense } from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import Sidebar from '@/components/Sidebar'
import RiskAlert from '@/components/RiskAlert'
import ExpiryAlert from '@/components/ExpiryAlert'
import MarketDataAlert from '@/components/MarketDataAlert'
import MarketCalendarAlert from '@/components/MarketCalendarAlert'
import NewsAheadAlert from '@/components/NewsAheadAlert'
import MarketSignalAlert from '@/components/MarketSignalAlert'
import StaleJournalAlert from '@/components/StaleJournalAlert'
import InactiveAccountAlert from '@/components/InactiveAccountAlert'
import BackupAlert from '@/components/BackupAlert'
import { isCombined } from '@/lib/accounts'
import { THEME_COOKIE, themeOf } from '@/lib/themes'
import { getUser, getAccountContext, getRiskInputs, getPlanRules, getMarketCalendar, getTodaySignals, getBackupStatus, getMarketCapture, getOwner } from '@/lib/session'

// Only the auth check is awaited here, so the redirect stays a real HTTP redirect and
// the shell (sidebar frame + loading.tsx placeholder) is sent right after it. The
// sidebar's accounts and the alert banners stream in through their own <Suspense>
// boundaries instead of holding up every page behind the RPC/accounts/risk loads.
// (Per the Next docs, a layout that awaits runtime data blocks navigation and keeps
// loading.tsx from showing.) All helpers share one read per request (lib/session), so the
// page below reuses the same user, account context and risk inputs.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getUser()
  if (!user) redirect('/login')
  void getAccountContext(user.id) // first in line (lib/supabase/atMost): the sidebar and the alerts wait for it
  const theme = themeOf((await cookies()).get(THEME_COOKIE)?.value)

  return (
    <div data-theme={theme} className="flex flex-col lg:flex-row h-full">
      <Suspense fallback={<SidebarPlaceholder />}>
        <AppSidebar userId={user.id} email={user.email ?? ''} />
      </Suspense>
      <main className="flex-1 flex flex-col overflow-hidden">
        {/* fallback null: a banner appearing is the only shift, same as before. */}
        <Suspense fallback={null}>
          <AppAlerts userId={user.id} />
        </Suspense>
        {children}
      </main>
    </div>
  )
}

async function AppSidebar({ userId, email }: { userId: string; email: string }) {
  const [{ accounts, selection }, plan, owner] = await Promise.all([getAccountContext(userId), getPlanRules(userId), getOwner()])
  return (
    <Sidebar email={email} owner={owner !== false}
      accounts={accounts.map(a => ({ id: a.id, name: a.name, kind: a.kind, status: a.status }))}
      selection={selection}
      blockedSessions={plan.rules?.blocked_sessions ?? []} />
  )
}

async function AppAlerts({ userId }: { userId: string }) {
  // Don't depend on accounts — started now so they overlap the account/risk loads.
  const marketCapture = getMarketCapture()
  const calendarP = getMarketCalendar()
  const signalP = getTodaySignals()
  const backup = getBackupStatus(userId)
  const { accounts, selection } = await getAccountContext(userId)
  // Risk warnings cover EVERY active account, whichever one is selected — a limit
  // about to break on the eval matters even while you're looking at the PA.
  const active = accounts.filter(a => a.status === 'active')
  const risk = await Promise.all(active.map(a => getRiskInputs(a.id)))
  const [{ calendar, health }, signals] = await Promise.all([calendarP, signalP])
  const viewing = isCombined(selection) ? null : accounts.find(a => a.id === selection)
  return (
    <>
      {viewing && viewing.status !== 'active' && (
        <InactiveAccountAlert account={{ name: viewing.name, status: viewing.status }}
          active={active.map(a => ({ id: a.id, name: a.name }))} />
      )}
      <MarketDataAlert status={marketCapture} />
      <BackupAlert status={backup} />
      <ExpiryAlert accounts={accounts} />
      <RiskAlert accounts={risk} showNames={active.length > 1} />
      <MarketSignalAlert signals={signals} />
      <MarketCalendarAlert calendar={calendar} health={health} />
      <NewsAheadAlert calendar={calendar} />
      {/* Reuses the risk inputs already loaded above — no extra queries. */}
      <StaleJournalAlert accounts={risk.map(r => ({ id: r.account.id, name: r.account.name, trades: r.trades }))} />
    </>
  )
}

// Same footprint as the real sidebar (260px column on desktop, top bar below lg), so
// nothing jumps when it streams in.
function SidebarPlaceholder() {
  return (
    <>
      <div className="lg:hidden shrink-0 h-14" style={{ background: 'var(--bg-card)', borderBottom: '1px solid var(--border)' }} />
      <div className="hidden lg:block h-full shrink-0" style={{ width: 260, background: 'var(--bg-card)', borderRight: '1px solid var(--border)' }} />
    </>
  )
}
