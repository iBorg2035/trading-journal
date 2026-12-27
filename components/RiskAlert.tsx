'use client'

import { usd } from '@/lib/format'
import { useMemo, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { AlertTriangle } from 'lucide-react'
import { computeAccountStatus, DAILY_LOSS_WARN_PCT, TRAILING_WARN_PCT, type RiskPayout, type RiskTrade } from '@/lib/risk'
import type { Account } from '@/lib/types'

const money = (n: number) => usd(Math.abs(n))

// App-wide banner: warns BEFORE the daily loss limit or trailing floor is hit, and
// says stop once either is breached — so the warning reaches you on whatever page
// you're logging trades from, not only on the Risk page.
export default function RiskAlert({ accounts, showNames }: { accounts: { account: Account; trades: RiskTrade[]; payouts: RiskPayout[] }[]; showNames: boolean }) {
  const pathname = usePathname()
  // "Today" must be the browser's trading day, not the server's UTC clock — render
  // nothing until mounted (hydration-safe, same pattern as RiskClient).
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false)
  const statuses = useMemo(
    () => (mounted ? accounts.map(a => ({ account: a.account, status: computeAccountStatus(a.trades, a.account, new Date(), a.payouts) })) : []),
    [accounts, mounted],
  )
  // The Risk page has its own full breakdown.
  if (!mounted || pathname.startsWith('/risk')) return null

  const alerts: { level: 'stop' | 'warn'; text: string }[] = []
  for (const { account, status } of statuses) {
    const who = showNames ? `${account.name}: ` : ''
    if (status.trailingBreached) {
      alerts.push({ level: 'stop', text: `${who}Trailing drawdown floor (${money(status.drawdownFloor)}) was hit — this account is likely failed. Check with your prop firm.` })
    } else if (status.hasTrailing && account.trailing_drawdown && !status.trailingLocked && status.cushion <= account.trailing_drawdown * TRAILING_WARN_PCT) {
      alerts.push({ level: 'warn', text: `${who}Only ${money(status.cushion)} left above your trailing drawdown floor of ${money(status.drawdownFloor)}.` })
    }
    if (status.dailyLimitBreached) {
      alerts.push({ level: 'stop', text: `${who}Daily loss limit hit (${money(status.todayPnl)} down vs ${money(status.dailyLossLimit ?? 0)} limit) — stop trading for today.` })
    } else if (status.hasDailyLimit && (status.dailyLossUsedPct ?? 0) >= DAILY_LOSS_WARN_PCT) {
      alerts.push({ level: 'warn', text: `${who}${Math.round((status.dailyLossUsedPct ?? 0) * 100)}% of today's ${money(status.dailyLossLimit ?? 0)} loss limit used — ${money(status.dailyLossRemaining ?? 0)} left. Consider stopping for the day.` })
    }
  }
  if (alerts.length === 0) return null

  return (
    <div className="shrink-0 px-4 lg:px-8 pt-4 space-y-2">
      {alerts.map(a => {
        const color = a.level === 'stop' ? 'var(--red)' : 'var(--yellow)'
        return (
          <Link key={a.text} href="/risk" className="flex items-center gap-3 rounded-lg px-4 py-2.5 text-sm hover:opacity-90"
            style={{ background: a.level === 'stop' ? 'color-mix(in srgb, var(--red) 12%, transparent)' : 'color-mix(in srgb, var(--yellow) 10%, transparent)', border: `1px solid ${color}` }}>
            <AlertTriangle size={16} style={{ color }} className="shrink-0" />
            <span style={{ color: 'var(--text)' }}>{a.text}</span>
          </Link>
        )
      })}
    </div>
  )
}
