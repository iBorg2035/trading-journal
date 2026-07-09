import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import JournalClient from './JournalClient'

export default async function JournalPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  // "Today" in US-Eastern trading time, not server UTC — toISOString() rolls to
  // tomorrow from 8pm ET onward, which would open the journal on the wrong day and
  // save evening reflections under tomorrow's date. ('en-CA' formats as YYYY-MM-DD.)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

  const [{ data: entries }, { data: rules }, { data: trades }, { data: screenshots }] = await Promise.all([
    supabase.from('journal_entries').select('*').eq('user_id', user!.id).limit(5000),
    supabase.from('rules').select('*').eq('user_id', user!.id).order('sort_order').limit(500),
    supabase.from('trades').select('date, symbol, net_pnl, side').eq('user_id', user!.id).not('net_pnl', 'is', null).limit(5000),
    supabase.from('journal_screenshots').select('*').eq('user_id', user!.id).limit(5000),
  ])

  return (
    <>
      <Header title="Journal" />
      <div className="flex-1 overflow-hidden">
        <JournalClient
          userId={user!.id}
          entries={entries ?? []}
          rules={rules ?? []}
          trades={trades ?? []}
          screenshots={screenshots ?? []}
          today={today}
        />
      </div>
    </>
  )
}
