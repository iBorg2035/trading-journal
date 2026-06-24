import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import ReviewClient from './ReviewClient'

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const params = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  // Default to current month
  const now = new Date()
  const monthParam = params.month || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const [yearStr, monStr] = monthParam.split('-')
  const year = parseInt(yearStr, 10)
  const mon = parseInt(monStr, 10) - 1
  const from = `${yearStr}-${monStr}-01`
  const lastDay = new Date(year, mon + 1, 0).getDate()
  const to = `${yearStr}-${monStr}-${String(lastDay).padStart(2, '0')}`

  const [{ data: trades }, { data: journal }] = await Promise.all([
    supabase
      .from('trades')
      .select('*')
      .eq('user_id', user!.id)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true })
      .order('time', { ascending: true, nullsFirst: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('journal_entries')
      .select('*')
      .eq('user_id', user!.id)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true }),
  ])

  return (
    <>
      <Header title="Monthly Review" />
      <div className="flex-1 overflow-y-auto p-8">
        <ReviewClient trades={trades ?? []} journal={journal ?? []} month={monthParam} />
      </div>
    </>
  )
}
