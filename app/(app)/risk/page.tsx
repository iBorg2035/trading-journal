import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import { loadRiskInputs } from '@/lib/riskInputs'
import RiskClient from './RiskClient'

export default async function RiskPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { account, configured, trades } = await loadRiskInputs(supabase, user!.id)

  return (
    <>
      <Header title="Risk" />
      <div className="flex-1 overflow-y-auto p-8">
        <RiskClient trades={trades} account={account} configured={configured} />
      </div>
    </>
  )
}
