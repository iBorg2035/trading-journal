// Is the weekly backup (supabase/functions/weekly-backup) still arriving? Read by the
// Settings card and by the banner that shows up when it isn't.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { OpenPage } from './openPage'

interface Run { at: string; bytes: number | null; detail: string | null }

export interface BackupStatus {
  ready: boolean        // false until its migration has run
  weekly: boolean       // the switch in Settings
  since: string | null  // when that was last changed
  sent: Run | null      // the last one that went out
  failed: Run | null    // the last try, when it's newer than `sent` and failed
}

export interface BackupRunRow { started_at: string; bytes: number | null; detail: string | null }

export async function loadBackupStatus(supabase: SupabaseClient, userId: string): Promise<BackupStatus> {
  const last = async (status: 'sent' | 'error'): Promise<BackupRunRow | null> => (await supabase.from('backup_runs').select('started_at, bytes, detail')
    .eq('user_id', userId).eq('status', status).order('started_at', { ascending: false }).limit(1).maybeSingle()).data
  const [pref, sent, failed] = await Promise.all([
    supabase.from('backup_prefs').select('weekly, updated_at').eq('user_id', userId).maybeSingle(),
    last('sent'),
    last('error'),
  ])
  return backupStatusOf(!pref.error, { pref: pref.data, sent, failed })
}

// The saved switch, and the newest run that was sent and the newest that failed.
export function backupStatusOf(ready: boolean, { pref, sent, failed }: OpenPage['backup']): BackupStatus {
  const run = (r: BackupRunRow | null): Run | null => r && { at: r.started_at, bytes: r.bytes, detail: r.detail }
  return {
    ready,
    weekly: pref?.weekly ?? false,
    since: pref?.updated_at ?? null,
    sent: run(sent),
    failed: failed && (!sent || Date.parse(failed.started_at) > Date.parse(sent.started_at)) ? run(failed) : null,
  }
}

const OVERDUE_DAYS = 8 // a week, and a day for a late one

// "Sun, Dec 27, 3:00 PM ET"
export const backupTime = (iso: string) => `${new Date(iso).toLocaleString('en-US', {
  timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})} ET`

// What to say when the weekly backup has stopped arriving; null while it's fine or off.
export function backupProblem(s: BackupStatus, now = new Date()): string | null {
  if (!s.ready || !s.weekly) return null
  // Counted from when it was switched on, if that's later than the last one.
  const from = Math.max(...[s.sent?.at, s.since].map(t => (t ? Date.parse(t) : 0)))
  if (now.getTime() - from < OVERDUE_DAYS * 86_400_000) return null
  const last = s.sent ? `since ${backupTime(s.sent.at)}` : 'yet'
  return `Your weekly journal backup hasn't been sent ${last}${s.failed?.detail ? ` (last error: ${s.failed.detail})` : ''}.`
}
