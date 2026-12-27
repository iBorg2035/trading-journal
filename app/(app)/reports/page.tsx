import Link from 'next/link'
import Header from '@/components/Header'
import { getServerSupabase, getUser, ownerPage } from '@/lib/session'
import { byTopic, checkedOn, reportsTableMissing, RULES_CHECK, type ReportListItem } from '@/lib/reports'
import EmailSwitch from './EmailSwitch'

const muted = { color: 'var(--text-muted)' }
const NEWEST = 2 // rules checks shown at once; the older ones fold away

function Cards({ reports }: { reports: ReportListItem[] }) {
  return (
    <ul className="grid gap-3 lg:grid-cols-2">
      {reports.map(r => (
        <li key={r.slug}>
          <Link href={`/reports/${r.slug}`} className="block h-full rounded-xl p-5 transition-colors hover:bg-[var(--bg-hover)]" style={{ border: '1px solid var(--border)' }}>
            <span className="block text-sm font-semibold">{r.title}</span>
            <span className="block text-sm mt-1.5 leading-relaxed" style={{ color: 'var(--text-muted)' }}>{r.summary}</span>
            <span className="block text-xs mt-3" style={muted}>{checkedOn(r)}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

// Every saved report, the answer first. The text is private to the signed-in user.
export default async function ReportsPage() {
  await ownerPage()
  const supabase = await getServerSupabase()
  const user = await getUser()
  const [{ data, error }, plan, failed] = await Promise.all([
    supabase.from('reports').select('slug, topic, title, summary, tested_on').eq('user_id', user!.id).order('position').order('title'),
    supabase.from('trading_plan').select('report_email').eq('user_id', user!.id).maybeSingle(),
    supabase.from('reports').select('title, email_error').eq('user_id', user!.id).not('email_error', 'is', null).is('emailed_at', null).order('position').limit(1),
  ])
  const reports = (data ?? []) as ReportListItem[]
  return (
    <>
      <Header title="Reports" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8 space-y-8">
        <p className="text-sm max-w-3xl" style={muted}>What the tests on your trades and on MNQ found. Open one for the numbers behind it.</p>
        {error ? (
          <p role="alert" className="text-sm" style={{ color: 'var(--red)' }}>
            {reportsTableMissing(error.message) ? 'Reports need their database update first.' : 'Your reports didn’t load. Refresh the page to try again.'}
          </p>
        ) : reports.length === 0 ? (
          <p className="text-sm">No reports saved yet.</p>
        ) : byTopic(reports).map(g => (
          <section key={g.topic}>
            <h2 className="text-sm font-semibold mb-3">{g.topic}</h2>
            {g.topic !== RULES_CHECK ? <Cards reports={g.reports} /> : (
              <>
                {!plan.error && <EmailSwitch userId={user!.id} email={user!.email ?? ''} initial={plan.data?.report_email ?? false}
                  problem={failed.data?.[0] ? `The email for ${failed.data[0].title} didn’t go out: ${failed.data[0].email_error}` : null} />}
                <Cards reports={g.reports.slice(0, NEWEST)} />
                {g.reports.length > NEWEST && (
                  <details className="mt-3">
                    <summary className="text-sm cursor-pointer mb-3" style={muted}>Earlier ({g.reports.length - NEWEST})</summary>
                    <Cards reports={g.reports.slice(NEWEST)} />
                  </details>
                )}
              </>
            )}
          </section>
        ))}
      </div>
    </>
  )
}
