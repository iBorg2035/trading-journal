import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import { loadRiskInputs } from '@/lib/riskInputs'
import { accountContext, selectedAccounts } from '@/lib/accounts'
import type { Payout } from '@/lib/types'
import PayoutsClient from './PayoutsClient'

export default async function PayoutsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { accounts, selection } = await accountContext(supabase, user!.id)
  // Payouts come from funded accounts. "All accounts" shows every performance
  // account; selecting one shows it (an eval shows a pointer to its PA instead).
  const shown = (selection === 'all' ? accounts : selectedAccounts(accounts, selection)).filter(a => a.kind === 'performance')

  const [inputs, { data: payouts }] = await Promise.all([
    Promise.all(shown.map(a => loadRiskInputs(supabase, a))),
    shown.length
      ? supabase.from('payouts').select('*').in('account_id', shown.map(a => a.id)).order('requested_on', { ascending: false })
      : Promise.resolve({ data: [] as Payout[] }),
  ])

  return (
    <>
      <Header title="Payouts" />
      <div className="flex-1 overflow-y-auto p-8 space-y-10">
        {shown.length === 0 && (
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
            Payouts are tracked on performance (funded) accounts. Pick one in the account switcher, or All accounts.
          </p>
        )}
        {inputs.map(({ account, trades }) => (
          <PayoutsClient key={account.id} account={account} trades={trades}
            payouts={((payouts ?? []) as Payout[]).filter(p => p.account_id === account.id).map(p => ({ ...p, amount: Number(p.amount) }))}
            showName={inputs.length > 1} />
        ))}
      </div>
    </>
  )
}
