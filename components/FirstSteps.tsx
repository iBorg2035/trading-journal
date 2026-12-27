import Link from 'next/link'

const STEPS = [
  { href: '/settings', title: 'Add your trading account', text: 'Its size, drawdown and loss limits. The Risk page and the warnings work from these.' },
  { href: '/plan', title: 'Set your rules', text: 'Your max loss per trade, the hours you trade, when you stop for the day. Your trades are checked against them.' },
  { href: '/trades', title: 'Put in your trades', text: 'Import a CSV from your broker or add them one by one. Both buttons are at the top of every page.' },
  { href: '/settings#ai-key', title: 'Turn on the AI coach', text: 'Optional. It runs on your own Claude key.' },
]

// The Dashboard of a journal with nothing in it yet.
export default function FirstSteps() {
  return (
    <section className="rounded-xl p-6 max-w-2xl mx-auto" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <h2 className="text-lg font-semibold">Welcome to your journal</h2>
      <p className="text-sm mt-1 mb-4" style={{ color: 'var(--text-muted)' }}>It’s empty for now. This gets it going:</p>
      <ol>
        {STEPS.map((s, i) => (
          <li key={s.title} style={{ borderTop: '1px solid var(--border)' }}>
            <Link href={s.href} className="flex gap-4 py-3 transition-opacity hover:opacity-80">
              <span className="text-sm font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>{i + 1}</span>
              <span>
                <span className="block text-sm font-semibold">{s.title}</span>
                <span className="block text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{s.text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  )
}
