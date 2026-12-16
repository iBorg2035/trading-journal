import { isCombined } from '@/lib/accounts'
import Header from '@/components/Header'
import { getUser, getAccountContext, getServerSupabase, getTodaySignal } from '@/lib/session'
import { signalStatus } from '@/lib/marketSignals'
import AccountsSettings, { isRetired } from './AccountsSettings'
import SignalAlertSettings from './SignalAlertSettings'

export default async function SettingsPage() {
  const user = await getUser()
  const supabase = await getServerSupabase()
  const [{ accounts, selection }, pref, signal] = await Promise.all([
    getAccountContext(user!.id),
    supabase.from('signal_alert_prefs').select('email').eq('user_id', user!.id).maybeSingle(),
    getTodaySignal(),
  ])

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
        <SignalAlertSettings userId={user!.id} email={user?.email ?? ''}
          initialOn={pref.data?.email ?? false} ready={!pref.error} today={signalStatus(signal).text} />
      </div>
    </>
  )
}
