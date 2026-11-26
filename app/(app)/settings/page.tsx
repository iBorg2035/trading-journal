import { isCombined } from '@/lib/accounts'
import Header from '@/components/Header'
import { getUser, getAccountContext } from '@/lib/session'
import AccountsSettings, { isRetired } from './AccountsSettings'

export default async function SettingsPage() {
  const user = await getUser()
  const { accounts, selection } = await getAccountContext(user!.id)

  return (
    <>
      <Header title="Settings" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8 max-w-2xl">
        <AccountsSettings
          email={user?.email ?? ''}
          userId={user!.id}
          accounts={accounts}
          initialId={isCombined(selection) ? ((accounts.find(a => !isRetired(a.status)) ?? accounts[0])?.id ?? null) : selection}
        />
      </div>
    </>
  )
}
