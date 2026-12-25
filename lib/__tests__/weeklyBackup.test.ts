import { describe, it, expect } from 'vitest'
import { gunzipSync } from 'node:zlib'
import type { SupabaseClient } from '@supabase/supabase-js'
import { attachment, backupEmail, backupFile, backupWeek, contents, PLAIN_LIMIT } from '@/supabase/functions/weekly-backup/backup'
import { backupProblem, loadBackupStatus, type BackupStatus } from '@/lib/backups'

const sunday = new Date('2026-12-27T20:00:05Z') // 3:00 PM in New York

describe('when the weekly backup goes out', () => {
  it('is Sunday from 20:00 UTC to midnight, and no other time', () => {
    expect(backupWeek(sunday)).toBe('2026-12-27')
    expect(backupWeek(new Date('2026-12-27T23:59:59Z'))).toBe('2026-12-27')
    expect(backupWeek(new Date('2026-12-27T19:59:59Z'))).toBeNull()
    expect(backupWeek(new Date('2026-12-28T00:00:00Z'))).toBeNull()
    expect(backupWeek(new Date('2026-12-26T21:00:00Z'))).toBeNull()
  })
})

describe('the file', () => {
  const file = backupFile("insert into public.trades (id) values ('1');\n", 'user-1', sunday)

  it('is named by the New York date and says how to use it, in comments only', () => {
    expect(file.name).toBe('trading-journal-backup-2026-12-27.sql')
    expect(backupFile('', 'u', new Date('2026-12-28T03:00:00Z')).name).toBe('trading-journal-backup-2026-12-27.sql') // still Sunday there
    const [intro, script] = file.text.split('\n\n')
    expect(intro.split('\n').every(l => l.startsWith('--'))).toBe(true)
    expect(intro).toContain('made Sunday, December 27, 2026')
    expect(intro).toContain('replace user-1 everywhere')
    expect(script).toBe("insert into public.trades (id) values ('1');\n")
  })

  it('survives the trip through email, zipped when it would be too big to send', async () => {
    const text = '-- “quotes”, ñ and 📈\n'
    const small = await attachment({ name: 'a.sql', text })
    expect(small.filename).toBe('a.sql')
    expect(Buffer.from(small.content, 'base64').toString('utf8')).toBe(text)

    const long = text.repeat(Math.ceil(PLAIN_LIMIT / text.length))
    const big = await attachment({ name: 'a.sql', text: long })
    expect(big.filename).toBe('a.sql.gz')
    expect(gunzipSync(Buffer.from(big.content, 'base64')).toString('utf8')).toBe(long)
  })
})

describe('the email', () => {
  it('says what is in the file', () => {
    expect(contents({ trades: 1200, journal_entries: 12, accounts: 1, payouts: 0, rules: 6 }))
      .toBe('1,200 trades, 12 journal days, 1 account, and your plan, rules, goals and settings')
    expect(contents({ backup_prefs: 1 })).toBe('your plan, rules, goals and settings')
  })

  it('has the same words in both versions, and a way to turn it off', () => {
    const m = backupEmail({ trades: 120 }, sunday, 'https://journal.example.test')
    expect(m.subject).toBe('Trading journal backup, December 27, 2026')
    for (const body of [m.text, m.html]) {
      expect(body).toContain('120 trades')
      expect(body).toContain("puts back what's missing")
      expect(body).toContain('https://journal.example.test/settings')
      expect(body).not.toMatch(/undefined|null|NaN/)
    }
  })
})

describe('noticing that backups stopped', () => {
  const now = new Date('2026-12-27T15:00:00Z')
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString()
  const run = (n: number, detail: string | null = null) => ({ at: daysAgo(n), bytes: 1000, detail })
  const s = (over: Partial<BackupStatus>): BackupStatus => ({ ready: true, weekly: true, since: daysAgo(60), sent: run(6.8), failed: null, ...over })

  it('says nothing while they arrive, when it is off, or before it is set up', () => {
    expect(backupProblem(s({}), now)).toBeNull()
    expect(backupProblem(s({ sent: run(30), weekly: false }), now)).toBeNull()
    expect(backupProblem(s({ sent: null, ready: false }), now)).toBeNull()
  })

  it('speaks up a day after a missed Sunday, with the reason if there is one', () => {
    expect(backupProblem(s({ sent: run(8.1) }), now)).toBe("Your weekly journal backup hasn't been sent since Sat, Dec 19, 7:36 AM ET.")
    expect(backupProblem(s({ sent: null, failed: run(0.1, 'AgentMail 401: bad key') }), now))
      .toBe("Your weekly journal backup hasn't been sent yet (last error: AgentMail 401: bad key).")
  })

  it('gives one that was only just switched on time to arrive', () => {
    expect(backupProblem(s({ sent: null, since: daysAgo(3) }), now)).toBeNull()
    expect(backupProblem(s({ sent: run(90), since: daysAgo(3) }), now)).toBeNull()
  })

  // A stand-in for the database: one answer per table and status.
  const db = (pref: { data?: unknown; error?: unknown }, runs: Record<string, unknown> = {}) => ({
    from: (table: string) => {
      let status = ''
      const q = {
        select: () => q, order: () => q, limit: () => q,
        eq: (k: string, v: string) => { if (k === 'status') status = v; return q },
        maybeSingle: async () => (table === 'backup_prefs' ? { data: null, error: null, ...pref } : { data: runs[status] ?? null, error: null }),
      }
      return q
    },
  }) as unknown as SupabaseClient

  it('only counts a failure that came after the last one that went out', async () => {
    const pref = { data: { weekly: true, updated_at: daysAgo(60) } }
    const sent = { started_at: daysAgo(2), bytes: 5, detail: null }
    const status = await loadBackupStatus(db(pref, { sent, error: { started_at: daysAgo(9), bytes: null, detail: 'old' } }), 'u')
    expect(status).toEqual({ ready: true, weekly: true, since: daysAgo(60), sent: { at: daysAgo(2), bytes: 5, detail: null }, failed: null })
    expect((await loadBackupStatus(db(pref, { sent, error: { started_at: daysAgo(1), bytes: null, detail: 'new' } }), 'u')).failed?.detail).toBe('new')
  })

  it('knows when its tables are not there yet', async () => {
    expect(await loadBackupStatus(db({ error: { message: "Could not find the table 'public.backup_prefs' in the schema cache" } }), 'u'))
      .toEqual({ ready: false, weekly: false, since: null, sent: null, failed: null })
  })
})
