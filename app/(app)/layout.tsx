import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import Sidebar from '@/components/Sidebar'
import RiskAlert from '@/components/RiskAlert'
import MarketDataAlert from '@/components/MarketDataAlert'
import { loadRiskInputs } from '@/lib/riskInputs'
import { accountContext } from '@/lib/accounts'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { accounts, selection } = await accountContext(supabase, user.id)
  // Risk warnings cover EVERY active account, whichever one is selected — a limit
  // about to break on the eval matters even while you're looking at the PA.
  const risk = await Promise.all(accounts.filter(a => a.status === 'active').map(a => loadRiskInputs(supabase, a)))

  return (
    <div className="flex h-full">
      <Sidebar email={user.email ?? ''}
        accounts={accounts.map(a => ({ id: a.id, name: a.name, kind: a.kind, status: a.status }))}
        selection={selection} />
      <main className="flex-1 flex flex-col overflow-hidden">
        <MarketDataAlert supabase={supabase} />
        <RiskAlert accounts={risk} showNames={accounts.filter(a => a.status === 'active').length > 1} />
        {children}
      </main>
    </div>
  )
}
