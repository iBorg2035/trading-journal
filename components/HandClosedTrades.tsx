import Link from 'next/link'
import { signedUsd, tradeTimes, usd } from '@/lib/format'
import { tradingDate } from '@/lib/risk'
import type { HandClosed } from '@/lib/tradeRange'

// Trades closed by hand (not by the stop or the target): what they were up at their best
// against what was kept (lib/tradeRange).
const muted = { color: 'var(--text-muted)' }
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

export default function HandClosedTrades({ stats }: {
  stats: HandClosed<{ date: string; time: string | null; exit_time: string | null; side: string; symbol: string }>
}) {
  const { winners, kept, best, biggest } = stats
  return (
    <div className="rounded-lg p-4 mb-6" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
      <h4 className="text-sm font-semibold">Trades you closed by hand</h4>
      {winners > 0 && (
        <p className="text-sm mt-1">
          {winners === 1 ? '1 winner' : `${winners} winners`} made <strong>{usd(kept)}</strong>. At their best points they were up <strong>{usd(best)}</strong>.
        </p>
      )}
      {biggest.length > 0 && (
        <div className="overflow-x-auto mt-3">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-left" style={muted}>
                <th className="font-normal py-1.5 pr-3">Gave back the most</th>
                <th className="font-normal py-1.5 px-3 text-right">Up at best</th>
                <th className="font-normal py-1.5 pl-3 text-right">Closed at</th>
              </tr>
            </thead>
            <tbody>
              {biggest.map(({ trade: t, best: up, kept: made }) => (
                <tr key={`${t.date} ${t.time} ${t.side}`} style={{ borderTop: '1px solid var(--border)' }}>
                  <td className="py-2 pr-3">
                    <Link prefetch={false} href={`/journal?date=${tradingDate(t.date, t.time)}`} className="hover:underline">{day(t.date)}</Link>
                    <span style={muted}> · {tradeTimes(t.time, t.exit_time)} · {t.side} {t.symbol}</span>
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">{signedUsd(up)}</td>
                  <td className="py-2 pl-3 text-right tabular-nums whitespace-nowrap font-semibold" style={{ color: made >= 0 ? 'var(--green)' : 'var(--red)' }}>{signedUsd(made)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs mt-3" style={muted}>After fees. Nobody catches the exact top; what matters is the same thing happening again and again.</p>
    </div>
  )
}
