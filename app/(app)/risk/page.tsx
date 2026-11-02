import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import { loadRiskInputs } from '@/lib/riskInputs'
import { accountContext, selectedAccounts } from '@/lib/accounts'
import RiskClient from './RiskClient'

const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export default async function RiskPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { accounts, selection } = await accountContext(supabase, user!.id)
  // "All accounts" shows every active account; a single selection shows just that one.
  const shown = selection === 'all' ? accounts.filter(a => a.status === 'active') : selectedAccounts(accounts, selection)
  const inputs = await Promise.all(shown.map(a => loadRiskInputs(supabase, a)))

  return (
    <>
      <Header title="Risk" />
      <div className="flex-1 overflow-y-auto p-8 space-y-10">
        {inputs.length === 0 && (
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No accounts yet — add one in Settings.</p>
        )}
        {inputs.map(({ account, trades, payouts }) => {
          const pnl = trades.reduce((s, t) => s + (t.net_pnl ?? 0), 0)
          const toGo = account.profit_target != null ? account.profit_target - pnl : null
          return (
            <section key={account.id} className="space-y-4">
              {inputs.length > 1 || account.kind === 'evaluation' ? (
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <h2 className="text-lg font-semibold">{account.name}</h2>
                  <span className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    {account.kind}{account.prop_firm ? ` · ${account.prop_firm}` : ''}{account.expires_on ? ` · expires ${account.expires_on}` : ''}
                  </span>
                  {toGo != null && (
                    <span className="text-sm" style={{ color: toGo <= 0 ? 'var(--green)' : 'var(--text-muted)' }}>
                      {toGo <= 0 ? `Profit target ${money(account.profit_target!)} reached` : `${money(toGo)} to the ${money(account.profit_target!)} profit target`}
                    </span>
                  )}
                </div>
              ) : null}
              <RiskClient trades={trades} payouts={payouts} account={account} configured />
            </section>
          )
        })}
      </div>
    </>
  )
}
