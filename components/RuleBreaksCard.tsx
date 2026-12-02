'use client'

import Link from 'next/link'
import { ShieldAlert, ShieldCheck } from 'lucide-react'
import { signedUsd } from '@/lib/insights'
import type { RuleBreakSummary, RuleKey } from '@/lib/planRules'

const muted = { color: 'var(--text-muted)' }
const pnlColor = (n: number) => (n < 0 ? 'var(--red)' : n > 0 ? 'var(--green)' : 'var(--text-muted)')

// "Plan rules": how many trades in view broke a rule the journal checks (lib/planRules),
// what they netted, and which rules. On Trades each rule filters the list (onPick);
// elsewhere `href` links to those trades on the Trades page.
export default function RuleBreaksCard({ summary, rulesText, scope, href, onPick, active = '' }: {
  summary: RuleBreakSummary
  rulesText: string[] // describeRules(): what's being checked
  scope: string       // "this week", "this range"
  href?: string
  onPick?: (key: RuleKey | 'any' | '') => void
  active?: string
}) {
  if (summary.checked === 0) return null
  const broke = summary.trades > 0
  const chip = { background: 'var(--bg)', border: '1px solid var(--border)' }

  return (
    <div className="rounded-xl px-5 py-4 text-sm space-y-2" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {broke ? <ShieldAlert size={15} style={{ color: 'var(--red)' }} /> : <ShieldCheck size={15} style={{ color: 'var(--green)' }} />}
        <span className="text-xs uppercase tracking-wider" style={muted}>Plan rules</span>
        {broke ? (
          <span>
            <b>{summary.trades}</b> of {summary.checked} trade{summary.checked === 1 ? '' : 's'} {scope} broke a rule —{' '}
            <b style={{ color: pnlColor(summary.netPnl) }}>{signedUsd(summary.netPnl)}</b>
          </span>
        ) : (
          <span>No rule breaks {scope} <span style={muted}>({summary.checked} trade{summary.checked === 1 ? '' : 's'} checked)</span></span>
        )}
      </p>
      {broke && (
        <div className="flex flex-wrap gap-2">
          {summary.byRule.map(r => {
            const text = <>{r.label}: {r.trades} · <span style={{ color: pnlColor(r.netPnl) }}>{signedUsd(r.netPnl)}</span></>
            return onPick ? (
              <button key={r.key} type="button" onClick={() => onPick(active === r.key ? '' : r.key)} aria-pressed={active === r.key}
                className="px-2.5 py-1 rounded-lg text-xs" style={{ ...chip, borderColor: active === r.key ? 'var(--text-muted)' : 'var(--border)' }}>
                {text}
              </button>
            ) : (
              <span key={r.key} className="px-2.5 py-1 rounded-lg text-xs" style={chip}>{text}</span>
            )
          })}
        </div>
      )}
      <p className="text-xs flex flex-wrap gap-x-3 gap-y-1" style={muted}>
        <span>Checking: {rulesText.join(' · ')}</span>
        <Link href="/plan" className="underline">Edit rules</Link>
        {broke && href && <Link href={href} className="underline">See these trades</Link>}
        {broke && onPick && active !== 'any' && <button type="button" onClick={() => onPick('any')} className="underline">Show only these trades</button>}
      </p>
    </div>
  )
}
