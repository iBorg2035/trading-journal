import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import Header from '@/components/Header'
import ReportBody from '@/components/ReportBody'
import { getServerSupabase, getUser, ownerPage } from '@/lib/session'
import { checkedOn, type Report } from '@/lib/reports'

const muted = { color: 'var(--text-muted)' }

export default async function ReportPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const supabase = await getServerSupabase()
  const user = await getUser()
  const [{ data, error }] = await Promise.all([
    supabase.from('reports').select('slug, topic, title, summary, tested_on, body')
      .eq('user_id', user!.id).eq('slug', slug).maybeSingle(),
    ownerPage(),
  ])
  const report = data as Report | null
  return (
    <>
      <Header title="Reports" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8">
        <Link href="/reports" className="inline-flex items-center gap-1.5 text-sm hover:underline" style={muted}><ArrowLeft size={14} aria-hidden="true" /> All reports</Link>
        {error ? (
          <p role="alert" className="text-sm mt-6" style={{ color: 'var(--red)' }}>This report didn’t load. Refresh the page to try again.</p>
        ) : !report ? (
          <p className="text-sm mt-6">There’s no report at this address.</p>
        ) : (
          <article className="mt-5">
            <h1 className="text-xl font-semibold">{report.title}</h1>
            <p className="text-base mt-2 max-w-3xl leading-relaxed">{report.summary}</p>
            <p className="text-xs mt-2 mb-6" style={muted}>{checkedOn(report)}</p>
            <ReportBody body={report.body} />
          </article>
        )}
      </div>
    </>
  )
}
