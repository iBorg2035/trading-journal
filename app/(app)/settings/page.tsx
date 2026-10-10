import Header from '@/components/Header'
import { createClient } from '@/lib/supabase/server'
import { accountContext } from '@/lib/accounts'
import AccountsSettings from './AccountsSettings'

export default async function SettingsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { accounts, selection } = await accountContext(supabase, user!.id)

  return (
    <>
      <Header title="Settings" />
      <div className="flex-1 overflow-y-auto p-8 max-w-2xl">
        <AccountsSettings
          email={user?.email ?? ''}
          userId={user!.id}
          accounts={accounts}
          initialId={selection === 'all' ? (accounts[0]?.id ?? null) : selection}
        />
      </div>
    </>
  )
}
