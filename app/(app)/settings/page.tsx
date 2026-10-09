import Header from '@/components/Header'
import { createClient } from '@/lib/supabase/server'
import { DEFAULT_ACCOUNT } from '@/lib/risk'
import type { AccountSettings } from '@/lib/types'
import SettingsClient from './SettingsClient'

export default async function SettingsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  await supabase.rpc('apply_due_account_settings')
  const { data: settings } = await supabase
    .from('account_settings')
    .select('*')
    .eq('user_id', user!.id)
    .maybeSingle()

  const initial: AccountSettings = settings ?? { ...DEFAULT_ACCOUNT, user_id: user!.id }

  return (
    <>
      <Header title="Settings" />
      <div className="flex-1 overflow-y-auto p-8 max-w-2xl">
        <SettingsClient userId={user!.id} email={user?.email ?? ''} initial={initial} />
      </div>
    </>
  )
}
