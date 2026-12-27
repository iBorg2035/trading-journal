import Link from 'next/link'
import { etCalendarDate } from '@/lib/risk'
import { AlertTriangle } from 'lucide-react'
import { expiryWarnings, expiryText } from '@/lib/expiry'
import type { Account } from '@/lib/types'

// Warns when an active account (typically an eval) expires within a week or already
// has. Server component: "today" is the ET CALENDAR date (the server clock is UTC) —
// not the trading day, which rolls at 18:00 ET and would call an account "expired"
// on the evening of its expiry date.
export default function ExpiryAlert({ accounts }: { accounts: Account[] }) {
  const today = etCalendarDate()
  const warnings = expiryWarnings(accounts, today)
  if (warnings.length === 0) return null
  return (
    <div className="shrink-0 px-4 pt-4 lg:px-8 space-y-2">
      {warnings.map(w => {
        const urgent = w.daysLeft <= 0
        const color = urgent ? 'var(--red)' : 'var(--yellow)'
        return (
          <Link key={w.id} href="/settings" className="flex items-center gap-3 rounded-lg px-4 py-2.5 text-sm hover:opacity-90"
            style={{ background: urgent ? 'color-mix(in srgb, var(--red) 12%, transparent)' : 'color-mix(in srgb, var(--yellow) 10%, transparent)', border: `1px solid ${color}` }}>
            <AlertTriangle size={16} style={{ color }} className="shrink-0" />
            <span style={{ color: 'var(--text)' }}>{expiryText(w)}</span>
          </Link>
        )
      })}
    </div>
  )
}
