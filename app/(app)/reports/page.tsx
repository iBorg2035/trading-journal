import Link from 'next/link'
import Header from '@/components/Header'
import { getServerSupabase, getUser, ownerPage } from '@/lib/session'
import { byTopic, reportDay, reportsTableMissing, type ReportListItem } from '@/lib/reports'

const muted = { color: 'var(--text-muted)' }

// Every saved report, the answer first. The text is private to the signed-in user.
export default async function ReportsPage() {
  await ownerPage()
  const supabase = await getServerSupabase()
  const user = await getUser()
  const { data, error } = await supabase.from('reports').select('slug, topic, title, summary, tested_on')
    .eq('user_id', user!.id).order('position').order('title')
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
            <ul className="grid gap-3 lg:grid-cols-2">
              {g.reports.map(r => (
                <li key={r.slug}>
                  <Link href={`/reports/${r.slug}`} className="block h-full rounded-xl p-5 transition-colors hover:bg-[var(--bg-hover)]" style={{ border: '1px solid var(--border)' }}>
                    <span className="block text-sm font-semibold">{r.title}</span>
                    <span className="block text-sm mt-1.5 leading-relaxed" style={{ color: '#a3a3a3' }}>{r.summary}</span>
                    <span className="block text-xs mt-3" style={muted}>Tested {reportDay(r.tested_on)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}
