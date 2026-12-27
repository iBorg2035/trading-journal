import { cookies } from 'next/headers'
import { CalendarX2 } from 'lucide-react'
import { serverCurrentTradingDate, tradingDate } from '@/lib/risk'
import { staleness } from '@/lib/staleness'
import { dayLabel } from '@/lib/weekly'
import DismissAlertButton from './DismissAlertButton'

export const STALE_COOKIE = 'tj_stale_ok'

const list = (names: string[]) =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

// "Your journal is out of date" — no trades logged for 2+ full trading days, or an
// active account 2+ trading days behind the others (lib/staleness). Server component:
// "today" is the ET trading day. Dismissing hides this exact message until it changes.
export default async function StaleJournalAlert({ accounts }: {
  accounts: { id: string; name: string; trades: { date: string; time: string | null }[] }[]
}) {
  const s = staleness(
    accounts.map(a => ({
      id: a.id,
      name: a.name,
      lastDay: a.trades.reduce<string | null>((m, t) => { const d = tradingDate(t.date, t.time); return m == null || d > m ? d : m }, null),
    })),
    serverCurrentTradingDate(),
  )
  if (!s) return null
  if ((await cookies()).get(STALE_COOKIE)?.value === s.signature) return null

  const lines: string[] = []
  if (s.missed > 0) {
    lines.push(`No trades logged since ${dayLabel(s.lastDay)} — ${s.missed} trading days. If you traded since then, those trades are missing from your journal.`)
  }
  // Group lagging accounts that stopped on the same day into one sentence.
  const byDay = new Map<string, string[]>()
  for (const a of s.lagging) byDay.set(a.lastDay, [...(byDay.get(a.lastDay) ?? []), a.name])
  for (const [day, names] of byDay) {
    lines.push(`${list(names)} ${names.length === 1 ? 'has' : 'have'} no trades since ${dayLabel(day)}, while your other accounts traded through ${dayLabel(s.lastDay)}. If ${names.length === 1 ? 'it' : 'they'} traded, those trades are missing.`)
  }

  return (
    <div className="shrink-0 px-4 pt-4 lg:px-8">
      <div className="flex items-start gap-3 rounded-lg px-4 py-2.5 text-sm"
        style={{ background: 'color-mix(in srgb, var(--yellow) 10%, transparent)', border: '1px solid var(--yellow)' }}>
        <CalendarX2 size={16} style={{ color: 'var(--yellow)' }} className="shrink-0 mt-0.5" />
        <div className="flex-1 space-y-0.5" style={{ color: 'var(--text)' }}>
          {lines.map(l => <p key={l}>{l}</p>)}
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Check that your daily trade logging is still running, or bring the trades in with Import at the top of the page.
          </p>
        </div>
        <DismissAlertButton cookie={STALE_COOKIE} value={s.signature} />
      </div>
    </div>
  )
}
