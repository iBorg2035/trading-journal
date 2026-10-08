import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import Sidebar from '@/components/Sidebar'
import RiskAlert from '@/components/RiskAlert'
import { loadRiskInputs } from '@/lib/riskInputs'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { account, configured, trades } = await loadRiskInputs(supabase, user.id)

  return (
    <div className="flex h-full">
      <Sidebar email={user.email ?? ''} />
      <main className="flex-1 flex flex-col overflow-hidden">
        {configured && <RiskAlert trades={trades} account={account} />}
        {children}
      </main>
    </div>
  )
}
