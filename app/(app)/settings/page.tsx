import { isCombined } from '@/lib/accounts'
import { cookies } from 'next/headers'
import Header from '@/components/Header'
import { getUser, getAccountContext, getServerSupabase, getTodaySignals, getBackupStatus, getOwner } from '@/lib/session'
import { setupStatuses, signalsSummary } from '@/lib/marketSignals'
import { isRetired } from '@/lib/accountStatus'
import { sealingKey } from '@/lib/aiKey'
import { signUpsOpen } from '@/lib/signIn'
import { THEME_COOKIE, themeOf } from '@/lib/themes'
import ThemeSettings from './ThemeSettings'
import AccountsSettings from './AccountsSettings'
import SignalAlertSettings from './SignalAlertSettings'
import BackupSettings from './BackupSettings'
import AiKeySettings from './AiKeySettings'
import PeopleSettings from './PeopleSettings'
import DeleteAccount from './DeleteAccount'

export default async function SettingsPage() {
  const user = await getUser()
  const supabase = await getServerSupabase()
  const owner = await getOwner()
  const [{ accounts, selection }, key] = await Promise.all([
    getAccountContext(user!.id),
    supabase.from('ai_keys').select('last4, saved_at').eq('person_id', user!.id).maybeSingle(),
  ])

  return (
    <>
      <Header title="Settings" />
      <div className="flex-1 overflow-y-auto p-4 lg:p-8 max-w-2xl">
        <ThemeSettings initial={themeOf((await cookies()).get(THEME_COOKIE)?.value)} />
        <AccountsSettings
          email={user?.email ?? ''}
          userId={user!.id}
          accounts={accounts}
          initialId={isCombined(selection) ? ((accounts.find(a => !isRetired(a.status)) ?? accounts[0])?.id ?? null) : selection}
        />
        {owner !== false && <OwnerEmails userId={user!.id} email={user?.email ?? ''} />}
        <AiKeySettings userId={user!.id} owner={owner !== false} ready={!key.error && sealingKey() !== null}
          saved={key.data && { last4: key.data.last4, savedAt: key.data.saved_at }} />
        {owner && <People />}
        {owner === false && <DeleteAccount userId={user!.id} email={user?.email ?? ''} />}
      </div>
    </>
  )
}

// The signal alerts and the weekly backup: they go out through the owner's inbox.
async function OwnerEmails({ userId, email }: { userId: string; email: string }) {
  const supabase = await getServerSupabase()
  const [pref, signals, backup] = await Promise.all([
    supabase.from('signal_alert_prefs').select('email').eq('user_id', userId).maybeSingle(),
    getTodaySignals(),
    getBackupStatus(userId),
  ])
  return (
    <>
      <SignalAlertSettings userId={userId} email={email}
        initialOn={pref.data?.email ?? false} ready={!pref.error} summary={signalsSummary(signals)} statuses={setupStatuses(signals)} />
      <BackupSettings userId={userId} email={email} status={backup} />
    </>
  )
}

// Who has been let in, for the owner.
async function People() {
  const supabase = await getServerSupabase()
  const [{ data }, open] = await Promise.all([
    supabase.from('invites').select('email, invited_at, joined_at, person_id').order('invited_at', { ascending: false }).order('email'),
    signUpsOpen(),
  ])
  return data && <PeopleSettings people={data} open={open} />
}
