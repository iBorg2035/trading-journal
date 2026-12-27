import Link from 'next/link'
import { DatabaseBackup } from 'lucide-react'
import { backupProblem, type BackupStatus } from '@/lib/backups'

// Shows only when the weekly backup is on and has stopped arriving (lib/backups): a
// backup that quietly fails is worth nothing on the day you need it.
export default async function BackupAlert({ status }: { status: Promise<BackupStatus> }) {
  const problem = backupProblem(await status)
  if (!problem) return null
  return (
    <div className="shrink-0 px-4 pt-4 lg:px-8">
      <div className="flex items-start gap-3 rounded-lg px-4 py-2.5 text-sm"
        style={{ background: 'color-mix(in srgb, var(--yellow) 10%, transparent)', border: '1px solid var(--yellow)' }}>
        <DatabaseBackup size={16} style={{ color: 'var(--yellow)' }} className="shrink-0 mt-0.5" />
        <p style={{ color: 'var(--text)' }}>
          {problem} <Link href="/settings" className="underline">Send one from Settings</Link>
        </p>
      </div>
    </div>
  )
}
