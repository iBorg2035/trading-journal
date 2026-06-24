import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import CalendarClient from './CalendarClient'

export default async function CalendarPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: trades } = await supabase
    .from('trades')
    .select('date, net_pnl, gross_pnl, fees')
    .eq('user_id', user!.id)
    .limit(5000)

  return (
    <>
      <Header title="Calendar" />
      <div className="flex-1 overflow-y-auto p-8">
        <CalendarClient trades={trades ?? []} />
      </div>
    </>
  )
}
