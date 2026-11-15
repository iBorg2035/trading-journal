import { redirect } from 'next/navigation'
import Sidebar from '@/components/Sidebar'
import RiskAlert from '@/components/RiskAlert'
import MarketDataAlert, { loadMarketCapture } from '@/components/MarketDataAlert'
import { loadRiskInputs } from '@/lib/riskInputs'
import { getServerSupabase, getUser, getAccountContext } from '@/lib/session'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Cached per request (lib/session) — the page below reuses the same user, client
  // and account context instead of re-running the auth call, RPC and accounts query.
  const [supabase, user] = await Promise.all([getServerSupabase(), getUser()])
  if (!user) redirect('/login')
  // Doesn't depend on accounts — start it now so it overlaps the account/risk loads.
  const marketCapture = loadMarketCapture(supabase)
  const { accounts, selection } = await getAccountContext(user.id)
  // Risk warnings cover EVERY active account, whichever one is selected — a limit
  // about to break on the eval matters even while you're looking at the PA.
  const risk = await Promise.all(accounts.filter(a => a.status === 'active').map(a => loadRiskInputs(supabase, a)))

  return (
    <div className="flex h-full">
      <Sidebar email={user.email ?? ''}
        accounts={accounts.map(a => ({ id: a.id, name: a.name, kind: a.kind, status: a.status }))}
        selection={selection} />
      <main className="flex-1 flex flex-col overflow-hidden">
        <MarketDataAlert status={marketCapture} />
        <RiskAlert accounts={risk} showNames={accounts.filter(a => a.status === 'active').length > 1} />
        {children}
      </main>
    </div>
  )
}
