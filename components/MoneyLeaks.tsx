import { Fragment } from 'react'
import type { LeakReport, TrendRow, LeakKey } from '@/lib/leaks'

// Monthly Review → "Where the money went": the habits that cost money this month,
// what simple rules would have done, when in the day the money is made or lost, and
// the same leaks month by month. Rendered on the server (no interactivity).

const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`
const signed = (n: number) => `${n > 0 ? '+' : ''}${money(n)}`
const pnlColor = (n: number) => (n > 0 ? 'var(--green)' : n < 0 ? 'var(--red)' : 'var(--text)')
const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }
// One hue for the cost bars (validated earlier for the Business page on #141414).
const BAR = '#4f8ff7'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthLabel = (m: string) => `${MONTHS[parseInt(m.slice(5, 7), 10) - 1]} ${m.slice(0, 4)}`
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`

const TREND_COLS: { key: LeakKey; label: string }[] = [
  { key: 'big_loss', label: 'Big losses' },
  { key: 'reentry', label: 'Re-entries' },
  { key: 'loss_streak', label: 'Loss streak' },
  { key: 'past_limit', label: 'Past limit' },
  { key: 'late', label: 'Overtrading' },
  { key: 'blocked', label: 'Blocked sessions' },
  { key: 'outside_window', label: 'Outside window' },
]

function Tile({ label, value, note, color }: { label: string; value: string; note: string; color?: string }) {
  return (
    <div className="rounded-xl p-5" style={card}>
      <p className="text-sm" style={muted}>{label}</p>
      <p className="text-2xl font-semibold mt-1" style={{ color: color ?? 'var(--text)' }}>{value}</p>
      <p className="text-xs mt-1" style={muted}>{note}</p>
    </div>
  )
}

function Head({ cols, first }: { cols: string[]; first: string }) {
  return (
    <thead>
      <tr className="text-xs text-left" style={muted}>
        <th className="px-6 py-2 font-normal">{first}</th>
        {cols.map(c => <th key={c} className="px-3 py-2 font-normal text-right whitespace-nowrap">{c}</th>)}
      </tr>
    </thead>
  )
}

export default function MoneyLeaks({ month, report, prev, trend, copiesNote }: {
  month: string
  report: LeakReport
  prev: LeakReport | null      // last month, for the change column
  trend: TrendRow[]
  copiesNote: string           // how copy-traded fills are counted in this view
}) {
  if (report.summary.count === 0) return null
  const { summary, leaks, daysPastLimit, whatIf, bySession, byHour } = report
  const actual = whatIf.find(w => w.key === 'actual')!
  const all = whatIf.find(w => w.key === 'all')
  const top = leaks[0]
  const maxCost = Math.max(...leaks.map(l => l.cost), 1)
  const prevCost = new Map(prev?.leaks.map(l => [l.key, l.cost]) ?? [])
  const trendCols = TREND_COLS.filter(c => trend.some(r => r.cost[c.key] > 0))
  const payoff = summary.avgLoss ? summary.avgWin / Math.abs(summary.avgLoss) : null

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-semibold">Where the money went</h3>
        <span className="text-xs" style={muted}>{monthLabel(month)} · {copiesNote}</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Tile label="Biggest leak" value={top && top.cost > 0 ? money(top.cost) : '—'} color={top && top.cost > 0 ? 'var(--red)' : undefined}
          note={top && top.cost > 0 ? top.label : 'No habit cost money this month'} />
        <Tile label="Days past the daily loss limit" value={`${daysPastLimit.days} of ${daysPastLimit.ofDays}`}
          color={daysPastLimit.days ? 'var(--red)' : 'var(--green)'}
          note={daysPastLimit.days ? `Those days lost ${money(-daysPastLimit.net)} in total` : 'Every day stayed inside its limit'} />
        <Tile label="Average win vs average loss" value={`${money(summary.avgWin)} / ${money(Math.abs(summary.avgLoss))}`}
          color={payoff != null && payoff < 1 ? 'var(--red)' : undefined}
          note={payoff == null ? 'No losing trades' : payoff < 1 ? `Losses are ${Math.round((1 / payoff - 1) * 100)}% bigger than wins` : `Wins are ${Math.round((payoff - 1) * 100)}% bigger than losses`} />
      </div>

      {/* Leaks, ranked by cost */}
      <div className="rounded-xl overflow-hidden" style={card}>
        <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
          <h4 className="text-sm font-semibold">Habits that cost money</h4>
          <p className="text-xs mt-0.5" style={muted}>The trades each habit produced. A trade can show up under more than one, so the costs overlap.</p>
        </div>
        {leaks.length === 0 ? (
          <p className="px-6 py-4 text-sm" style={muted}>None this month.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <Head first="Habit" cols={['Trades', 'Win rate', 'Net', 'Cost', ...(prev ? ['Last month'] : [])]} />
              <tbody className="tabular-nums">
                {leaks.map(l => (
                  <tr key={l.key} style={{ borderTop: '1px solid var(--border)' }}>
                    <td className="px-6 py-2.5">
                      <span className="font-medium">{l.label}</span>
                      <span className="block text-xs" style={muted}>{l.note}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right">{l.count}</td>
                    <td className="px-3 py-2.5 text-right">{Math.round(l.winRate)}%</td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap" style={{ color: pnlColor(l.netPnl) }}>{signed(l.netPnl)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap" style={{ minWidth: 160 }}>
                      <div className="flex items-center justify-end gap-2">
                        {l.cost > 0 && <span className="h-2.5" style={{ width: `${Math.max((l.cost / maxCost) * 90, 2)}px`, background: BAR, borderRadius: '0 4px 4px 0' }} />}
                        <span>{l.cost > 0 ? money(l.cost) : '—'}</span>
                      </div>
                    </td>
                    {prev && (
                      <td className="px-3 py-2.5 text-right whitespace-nowrap" style={muted}>
                        {prevCost.has(l.key) ? money(prevCost.get(l.key)!) : '—'}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* What-ifs */}
      <div className="rounded-xl overflow-hidden" style={card}>
        <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
          <h4 className="text-sm font-semibold">If you had followed simple rules</h4>
          <p className="text-xs mt-0.5" style={muted}>
            The same trades with the ones a rule would have stopped taken out. Hindsight: it assumes everything else stays the same.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <Head first="Rule" cols={['Trades kept', 'Net', 'Difference']} />
            <tbody className="tabular-nums">
              {whatIf.map(w => {
                const diff = w.net - actual.net
                const strong = w.key === 'actual' || w.key === 'all'
                return (
                  <Fragment key={w.key}>
                    <tr style={{ borderTop: '1px solid var(--border)' }}>
                      <td className={`px-6 py-2.5 ${strong ? 'font-semibold' : ''}`}>{w.label}</td>
                      <td className="px-3 py-2.5 text-right">{w.trades} of {actual.trades}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap font-semibold" style={{ color: pnlColor(w.net) }}>
                        {signed(w.net)}
                        {w.atBest && <span className="block text-xs font-normal" style={muted}>at best</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap" style={{ color: w.key === 'actual' ? 'var(--text-muted)' : pnlColor(diff) }}>
                        {w.key === 'actual' ? '—' : signed(diff)}
                      </td>
                    </tr>
                    {/* Its own row: in the label's column it turns into a tall strip on a phone. */}
                    {w.note && <tr><td colSpan={4} className="px-6 pb-3 text-xs" style={muted}>{w.note}</td></tr>}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
        {all && all.net > actual.net && (
          <p className="px-6 py-3 text-xs" style={{ ...muted, borderTop: '1px solid var(--border)' }}>
            With all the rules: {signed(all.net)} instead of {signed(actual.net)}, from {all.trades} trades instead of {actual.trades}.
          </p>
        )}
      </div>

      {/* When in the day */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {[
          { title: 'By session', first: 'Session', rows: bySession.map(s => ({ ...s, key: s.session, sub: `${s.hours} ET` })) },
          { title: 'By entry hour (ET)', first: 'Hour', rows: byHour.map(h => ({ ...h, key: String(h.hour), label: hourLabel(h.hour), sub: '' })) },
        ].map(block => (
          <div key={block.title} className="rounded-xl overflow-hidden" style={card}>
            <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
              <h4 className="text-sm font-semibold">{block.title}</h4>
            </div>
            <table className="w-full text-sm">
              <Head first={block.first} cols={['Trades', 'Win rate', 'Net']} />
              <tbody className="tabular-nums">
                {block.rows.map(r => (
                  <tr key={r.key} style={{ borderTop: '1px solid var(--border)' }}>
                    <td className="px-6 py-2 whitespace-nowrap">{r.label}{r.sub && <span className="text-xs ml-2" style={muted}>{r.sub}</span>}</td>
                    <td className="px-3 py-2 text-right">{r.count}</td>
                    <td className="px-3 py-2 text-right">{Math.round(r.winRate)}%</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap font-semibold" style={{ color: pnlColor(r.netPnl) }}>{signed(r.netPnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>

      {/* Month by month */}
      {trend.length > 0 && (
        <div className="rounded-xl overflow-hidden" style={card}>
          <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
            <h4 className="text-sm font-semibold">Month by month</h4>
            <p className="text-xs mt-0.5" style={muted}>What each habit cost, every month. These are the numbers to watch shrink.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <Head first="Month" cols={['Trades', 'Net', 'Win rate', 'Avg win / loss', ...trendCols.map(c => c.label), 'Days past limit']} />
              <tbody className="tabular-nums">
                {[...trend].reverse().map(r => (
                  <tr key={r.month} style={{ borderTop: '1px solid var(--border)', background: r.month === month ? 'var(--bg-hover, rgba(255,255,255,0.03))' : undefined }}>
                    <td className="px-6 py-2 whitespace-nowrap font-medium">{monthLabel(r.month)}</td>
                    <td className="px-3 py-2 text-right">{r.trades}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap font-semibold" style={{ color: pnlColor(r.net) }}>{signed(r.net)}</td>
                    <td className="px-3 py-2 text-right">{Math.round(r.winRate)}%</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">{money(r.avgWin)} / {money(Math.abs(r.avgLoss))}</td>
                    {trendCols.map(c => (
                      <td key={c.key} className="px-3 py-2 text-right whitespace-nowrap" style={r.cost[c.key] > 0 ? { color: 'var(--red)' } : muted}>
                        {r.cost[c.key] > 0 ? money(-r.cost[c.key]) : '—'}
                      </td>
                    ))}
                    <td className="px-3 py-2 text-right">{r.daysPastLimit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}
