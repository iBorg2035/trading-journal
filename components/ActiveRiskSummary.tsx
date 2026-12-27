'use client'

import { useMemo, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { computeAccountStatus, TRAILING_WARN_PCT, type RiskPayout, type RiskTrade } from '@/lib/risk'
import { setAccountView } from '@/lib/accountCookie'
import { usd } from '@/lib/format'
import type { Account } from '@/lib/types'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }

// Risk page, when one account is selected: the other live accounts at a glance, so a
// cushion about to run out isn't hidden behind the account you happen to be viewing.
export default function ActiveRiskSummary({ accounts }: { accounts: { account: Account; trades: RiskTrade[]; payouts: RiskPayout[] }[] }) {
  const router = useRouter()
  // "Today" is the browser's trading day (same pattern as RiskClient / RiskAlert).
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false)
  const rows = useMemo(
    () => (mounted ? accounts.map(a => ({ account: a.account, s: computeAccountStatus(a.trades, a.account, new Date(), a.payouts) })) : []),
    [accounts, mounted],
  )
  if (accounts.length === 0) return null
  const view = (id: string) => { setAccountView(id); router.refresh() }

  return (
    <section className="rounded-xl p-6 space-y-3" style={cardStyle} aria-labelledby="active-risk">
      <div>
        <h2 id="active-risk" className="text-sm font-semibold">Your other active accounts</h2>
        <p className="text-xs" style={muted}>Room left before each one&apos;s limits. The account selected in the sidebar is below.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)' }}>
              {['Account', 'Balance', 'Left above drawdown floor', "Left of today's loss limit", ''].map(h => (
                <th key={h} className="py-2 pr-4 text-left text-xs uppercase tracking-wider font-normal" style={muted}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {accounts.map(({ account }) => {
              const s = rows.find(r => r.account.id === account.id)?.s
              const tight = !!s && s.hasTrailing && !s.trailingBreached && !!account.trailing_drawdown && s.cushion <= account.trailing_drawdown * TRAILING_WARN_PCT
              return (
                <tr key={account.id} style={{ borderBottom: '1px solid var(--border)' }}>
                  <td className="py-2 pr-4 font-medium">{account.name}</td>
                  <td className="py-2 pr-4">{s ? usd(s.balance) : '…'}</td>
                  <td className="py-2 pr-4" style={{ color: !s ? undefined : s.trailingBreached ? 'var(--red)' : tight ? 'var(--yellow)' : undefined }}>
                    {!s ? '…' : !s.hasTrailing ? '—' : s.trailingBreached ? `Breached (floor ${usd(s.drawdownFloor)})` : `${usd(s.cushion)} (floor ${usd(s.drawdownFloor)})`}
                  </td>
                  <td className="py-2 pr-4" style={{ color: s?.dailyLimitBreached ? 'var(--red)' : undefined }}>
                    {!s ? '…' : !s.hasDailyLimit ? '—' : s.dailyLimitBreached ? 'Limit hit: stop for today' : `${usd(s.dailyLossRemaining ?? 0)} of ${usd(s.dailyLossLimit ?? 0)}`}
                  </td>
                  <td className="py-2 text-right">
                    <button type="button" onClick={() => view(account.id)} className="text-xs underline" style={muted}>View</button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
