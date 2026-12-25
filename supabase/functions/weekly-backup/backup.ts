// The weekly backup's file and email, as plain functions so vitest can check them. What
// goes in the file comes from the database: journal_backup in
// supabase/migrations/20261224000200_weekly_backup.sql.

const TZ = 'America/New_York'
const et = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...o }).format(d)

export type Counts = Record<string, number> // rows in the file, per table

// The Sunday a scheduled run is for ('YYYY-MM-DD'), or null outside Sunday 20:00-23:59 UTC.
export function backupWeek(now: Date): string | null {
  return now.getUTCDay() === 0 && now.getUTCHours() >= 20 ? now.toISOString().slice(0, 10) : null
}

// The parts worth counting out loud; the rest (plan, rules, goals...) is summed up.
const NAMED: [table: string, one: string, many: string][] = [
  ['trades', 'trade', 'trades'],
  ['journal_entries', 'journal day', 'journal days'],
  ['notebook_entries', 'notebook page', 'notebook pages'],
  ['weekly_reviews', 'weekly review', 'weekly reviews'],
  ['backtest_trades', 'backtest trade', 'backtest trades'],
  ['accounts', 'account', 'accounts'],
  ['payouts', 'payout', 'payouts'],
  ['prop_costs', 'cost', 'costs'],
]

// "120 trades, 12 journal days, 3 accounts, and your plan, rules, goals and settings"
export function contents(counts: Counts): string {
  const named = NAMED.filter(([t]) => counts[t] > 0)
    .map(([t, one, many]) => `${counts[t].toLocaleString('en-US')} ${counts[t] === 1 ? one : many}`)
  return [...named, `${named.length ? 'and ' : ''}your plan, rules, goals and settings`].join(', ')
}

// The file itself: how to use it, then the script that puts everything back.
export function backupFile(sql: string, userId: string, now: Date): { name: string; text: string } {
  const made = et(now, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  return {
    name: `trading-journal-backup-${new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now)}.sql`,
    text: `-- Trading journal backup, made ${made} ET.
--
-- To restore: in Supabase, open the SQL Editor, paste this whole file in and press Run.
-- It puts back what's missing and doesn't change what's still there. The table it ends
-- with compares this file with what's in the journal now.
--
-- Into a new Supabase project: set that up first (SETUP.md), sign in to the journal once,
-- then replace ${userId} everywhere in this file with your new
-- user id (in Supabase: Authentication, then Users).

${sql}`,
  }
}

// AgentMail takes at most 6 MB per email and base64 adds a third. Past this size the file
// goes out gzipped (a double-click unpacks it).
export const PLAIN_LIMIT = 4_000_000

const base64 = (bytes: Uint8Array): string => {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

export async function attachment(file: { name: string; text: string }): Promise<{ filename: string; content_type: string; content: string }> {
  const bytes = new TextEncoder().encode(file.text)
  if (bytes.length <= PLAIN_LIMIT) return { filename: file.name, content_type: 'text/plain; charset=utf-8', content: base64(bytes) }
  const zipped = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
  return { filename: `${file.name}.gz`, content_type: 'application/gzip', content: base64(new Uint8Array(await new Response(zipped).arrayBuffer())) }
}

export function backupEmail(counts: Counts, now: Date, appUrl: string): { subject: string; text: string; html: string } {
  const day = et(now, { year: 'numeric', month: 'long', day: 'numeric' })
  const settings = `${appUrl}/settings`
  const paragraphs = [
    `Your trading journal as of ${day} is in the attached file: ${contents(counts)}.`,
    'Keep this email. Each file is complete on its own, so the newest one is usually all you need. An older one helps if you notice a mistake late.',
    "To restore it: in Supabase, open the SQL Editor, paste the whole file in and press Run. It puts back what's missing and doesn't change what's still there.",
    'Not in the file: the screenshot pictures themselves, and market prices.',
  ]
  return {
    subject: `Trading journal backup, ${day}`,
    text: [...paragraphs, `Send one any time, or turn this off, in Settings: ${settings}`].join('\n\n'),
    html: `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111;max-width:560px">
${paragraphs.map(p => `<p style="margin:0 0 12px">${p}</p>`).join('\n')}
<p style="margin:0;color:#666;font-size:12px">Send one any time, or turn this off, in <a href="${settings}" style="color:#2563eb">Settings</a>.</p>
</div>`,
  }
}
