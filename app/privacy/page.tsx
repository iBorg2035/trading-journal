import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Privacy · Trading Journal',
  description: 'What this journal keeps, who can see it, and how to delete it.',
}

// Open to everyone, signed in or not (proxy.ts). Google asks for its address before it lets
// people outside the owner's organization sign in. Keep it true: when the journal starts
// keeping or sending something new, it belongs here.
const SECTIONS: { title: string; points: string[] }[] = [
  {
    title: 'What it keeps',
    points: [
      'From Google, if you sign in that way: your name, email address and profile picture. They’re only used to sign you in.',
      'What you put in: trades, journal entries, notes, screenshots, plans, goals, payouts and settings.',
      'Your Claude API key, if you add one. It’s encrypted before it’s saved.',
      'Cookies that keep you signed in and remember choices, such as which account you’re looking at.',
    ],
  },
  {
    title: 'Who can see it',
    points: [
      'Other people who use this journal can’t see yours.',
      'The person who runs it looks after the database, so they could.',
      'It’s never sold, there are no ads, and nothing here follows you to other sites.',
    ],
  },
  {
    title: 'Who else handles it',
    points: [
      'Supabase stores the data and runs the sign-in. Vercel runs the website. Both keep technical records, such as IP addresses, for a while.',
      'Anthropic, only when you use the AI coach: it gets a summary worked out from your trades and the rules you set, not your notes or screenshots.',
    ],
  },
  {
    title: 'Deleting it',
    points: [
      'Settings → Delete my account deletes your account and everything you’ve put in. To keep a copy of your trades and journal, use Export in Settings first.',
      'You can also take the journal’s access away in your Google Account. That stops the sign-in, but doesn’t delete what’s here.',
    ],
  },
  {
    title: 'Questions',
    points: ['This is a private journal that people join by invitation. Ask the person who invited you.'],
  },
]

export default function PrivacyPage() {
  return (
    <main className="min-h-screen px-4 py-12" style={{ background: 'var(--bg)' }}>
      <div className="w-full max-w-xl mx-auto">
        <Link href="/login" className="flex items-center gap-3 mb-8 w-fit">
          <span className="w-8 h-8 rounded-lg flex items-center justify-center text-sm font-bold" style={{ background: 'var(--accent)', color: '#000' }}>
            TJ
          </span>
          <span className="font-semibold text-lg">Trading Journal</span>
        </Link>
        <h1 className="font-semibold text-2xl">Privacy</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>Last changed December 27, 2026</p>
        {SECTIONS.map(s => (
          <section key={s.title} className="mt-8">
            <h2 className="font-semibold mb-2">{s.title}</h2>
            <ul className="space-y-2 text-sm list-disc pl-5" style={{ color: 'var(--text-muted)' }}>
              {s.points.map(p => <li key={p}>{p}</li>)}
            </ul>
          </section>
        ))}
      </div>
    </main>
  )
}
