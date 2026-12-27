import { getServerSupabase, getUser, getAccountContext } from '@/lib/session'
import Header from '@/components/Header'
import { etCalendarDate } from '@/lib/risk'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { isMissingPropCosts, PROP_COSTS_MIGRATION, type BusinessPayout, type PropCost } from '@/lib/propBusiness'
import BusinessClient from './BusinessClient'

// The whole prop business, whichever account the sidebar has selected: what the
// accounts and subscriptions cost (prop_costs) against the payouts taken.
export default async function BusinessPage() {
  const supabase = await getServerSupabase()
  const user = await getUser()
  const { accounts } = await getAccountContext(user!.id)

  const [costsRes, payoutsRes] = await Promise.all([
    fetchAll<PropCost>((from, to) => supabase.from('prop_costs')
      .select('id, account_id, category, label, amount, spent_on, repeats, ends_on, notes')
      .eq('user_id', user!.id)
      .order('spent_on', { ascending: false })
      .order('id')
      .range(from, to), 5000),
    fetchAll<BusinessPayout>((from, to) => supabase.from('payouts')
      .select('account_id, amount, status, requested_on, paid_on')
      .eq('user_id', user!.id)
      .order('requested_on')
      .order('id')
      .range(from, to), 5000),
  ])
  const missing = isMissingPropCosts(costsRes.error?.message)
  const muted = { color: 'var(--text-muted)' }

  return (
    <>
      <Header title="Business" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8 space-y-6">
        {missing && (
          <div className="px-4 py-3 rounded-lg text-sm" style={{ background: 'color-mix(in srgb, var(--yellow) 8%, transparent)', border: '1px solid var(--yellow)' }}>
            Run <code>{PROP_COSTS_MIGRATION}</code> in the Supabase SQL Editor to start recording costs. Payouts already count below.
          </div>
        )}
        {costsRes.error && !missing && (
          <div className="px-4 py-3 rounded-lg text-sm" style={{ background: 'color-mix(in srgb, var(--red) 10%, transparent)', border: '1px solid var(--red)', color: 'var(--red)' }}>
            Could not load your costs: {costsRes.error.message}
          </div>
        )}
        {payoutsRes.error && (
          <div className="px-4 py-3 rounded-lg text-sm" style={{ background: 'color-mix(in srgb, var(--red) 10%, transparent)', border: '1px solid var(--red)', color: 'var(--red)' }}>
            Could not load your payouts: {payoutsRes.error.message}
          </div>
        )}
        <BusinessClient
          accounts={accounts.map(a => ({ id: a.id, name: a.name, kind: a.kind, status: a.status, created_at: a.created_at }))}
          costs={costsRes.error ? [] : costsRes.data.map(c => ({ ...c, amount: Number(c.amount) }))}
          payouts={payoutsRes.data.map(p => ({ ...p, amount: Number(p.amount) }))}
          today={etCalendarDate()}
          editable={!costsRes.error}
        />
        <p className="text-xs max-w-3xl" style={muted}>
          Trading P&amp;L inside a prop account isn&apos;t money until it&apos;s paid out, so this page counts payouts (approved or paid, from the
          Payouts page) against every cost you record here. Monthly costs keep counting each month until you give them an end date.
        </p>
      </div>
    </>
  )
}
