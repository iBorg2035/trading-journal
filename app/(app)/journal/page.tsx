import { createClient } from '@/lib/supabase/server'
import { accountContext, accountMatch } from '@/lib/accounts'
import Header from '@/components/Header'
import JournalClient from './JournalClient'
import { loadRuleChecks } from '@/lib/ruleChecks'

export default async function JournalPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const params = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { selection } = await accountContext(supabase, user!.id)

  // "Today" in US-Eastern trading time, not server UTC — toISOString() rolls to
  // tomorrow from 8pm ET onward, which would open the journal on the wrong day and
  // save evening reflections under tomorrow's date. ('en-CA' formats as YYYY-MM-DD.)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  // Deep links from Monthly Review land on a specific day.
  const initialDate = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : today

  // Full trade rows — the day view opens trades in the trade modal for edit/close.
  // Open positions (net_pnl NULL) are part of the day's activity, so no closed filter.
  const [{ data: entries }, { rules, days: ruleDays }, { data: trades }, { data: screenshots }] = await Promise.all([
    supabase.from('journal_entries').select('*').eq('user_id', user!.id).limit(5000),
    loadRuleChecks(supabase, user!.id),
    supabase.from('trades').select('*').eq('user_id', user!.id).match(accountMatch(selection)).order('time', { ascending: true, nullsFirst: true }).limit(5000),
    supabase.from('journal_screenshots').select('*').eq('user_id', user!.id).limit(5000),
  ])

  return (
    <>
      <Header title="Journal" />
      <div className="flex-1 overflow-hidden">
        <JournalClient
          key={initialDate}
          userId={user!.id}
          entries={entries ?? []}
          rules={rules}
          ruleDays={ruleDays}
          trades={trades ?? []}
          screenshots={screenshots ?? []}
          today={today}
          initialDate={initialDate}
        />
      </div>
    </>
  )
}
