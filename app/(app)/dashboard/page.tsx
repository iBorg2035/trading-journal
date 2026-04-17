import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import DashboardClient from './DashboardClient'

export default async function DashboardPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: trades } = await supabase
    .from('trades')
    .select('*')
    .eq('user_id', user!.id)
    .order('date', { ascending: false })

  return (
    <>
      <Header title="Dashboard" />
      <div className="flex-1 overflow-y-auto p-8">
        <DashboardClient trades={trades ?? []} />
      </div>
    </>
  )
}
