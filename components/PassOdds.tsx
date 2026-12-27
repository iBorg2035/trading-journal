'use client'

import { useMemo } from 'react'
import { Dice5 } from 'lucide-react'
import { simulateOdds } from '@/lib/passOdds'

export interface OddsSample {
  days: number[]          // daily P&L sample
  pooled: boolean         // true = the account had too few days; all accounts (copies once) used
  horizon: number         // trading days simulated
  untilExpiry: boolean    // horizon is the days left before the account expires
  expired: boolean        // expires_on is in the past: no odds to show
  profitTarget: number | null
}

export interface OddsAccountState {
  startingBalance: number
  balance: number
  highWaterMark: number
  totalPayouts: number
  drawdownFloor: number
  cushion: number
  hasTrailing: boolean
  trailing: number | null
  locksAtInitial: boolean
  lockOffset: number
  intraday: boolean
}

const MIN_DAYS = 5
const pct = (x: number) => `${Math.round(x * 100)}%`
const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 0 })}`

export default function PassOdds({ sample, state }: { sample: OddsSample; state: OddsAccountState }) {
  const remaining = sample.profitTarget != null ? state.startingBalance + sample.profitTarget - state.totalPayouts - state.balance : null
  const target = remaining != null && remaining > 0 ? state.balance + remaining : null

  const result = useMemo(() => sample.days.length < MIN_DAYS ? null : simulateOdds({
    balance: state.balance,
    highWaterMark: state.highWaterMark,
    trailing: state.hasTrailing ? state.trailing : null,
    locksAtInitial: state.locksAtInitial,
    lockAt: state.startingBalance + state.lockOffset,
    floor: state.hasTrailing ? state.drawdownFloor : null,
    target,
    days: sample.days,
    horizon: sample.horizon,
  // Primitive deps: RiskClient passes `state` as a new object every render, and this
  // runs 4,000 simulated paths — don't redo them when nothing changed.
  }), [sample, target, state.balance, state.highWaterMark, state.hasTrailing, state.trailing,
    state.locksAtInitial, state.startingBalance, state.lockOffset, state.drawdownFloor])

  const losing = sample.days.filter(d => d < 0)
  const avgLoss = losing.length ? losing.reduce((s, d) => s + d, 0) / losing.length : null
  const avgDay = sample.days.length ? sample.days.reduce((s, d) => s + d, 0) / sample.days.length : 0
  const survivable = state.hasTrailing && avgLoss != null && state.cushion > 0 ? Math.floor(state.cushion / Math.abs(avgLoss)) : null

  const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
  const tile = (label: string, value: string, color: string, hint?: string) => (
    <div className="rounded-lg p-3" style={{ background: 'var(--bg)' }}>
      <p className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{label}</p>
      <p className="text-2xl font-semibold" style={{ color }}>{value}</p>
      {hint && <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{hint}</p>}
    </div>
  )

  return (
    <div className="rounded-xl p-6" style={cardStyle}>
      <h3 className="text-sm font-semibold flex items-center gap-2 mb-1"><Dice5 size={15} /> {target != null ? 'Pass / Bust Odds' : 'Survival Odds'}</h3>
      <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>
        {result ? result.runs.toLocaleString() : 'Thousands of'} simulated futures over the next {sample.horizon} trading days
        {sample.untilExpiry ? ' (until the account expires)' : ''}, each day drawn at random from your real daily results.
      </p>

      {!result ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Needs at least {MIN_DAYS} trading days of results — {sample.days.length} so far.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {target != null && tile('Pass', pct(result.pass), 'var(--green)',
              result.medianDaysToPass != null ? `~${result.medianDaysToPass} days when it does · ${money(remaining!)} to go` : `${money(remaining!)} to go`)}
            {state.hasTrailing && tile('Bust', pct(result.bust), 'var(--red)',
              result.medianDaysToBust != null ? `~${result.medianDaysToBust} days when it does` : undefined)}
            {tile(target != null ? 'Neither yet' : 'Still alive', pct(result.neither + (target == null ? result.pass : 0)), 'var(--text)',
              `after ${sample.horizon} days`)}
            {survivable != null && tile('Losing days left', String(survivable), survivable <= 2 ? 'var(--red)' : survivable <= 4 ? 'var(--yellow)' : 'var(--text)',
              `average losing day ${money(avgLoss!)}`)}
          </div>
          <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
            Based on {sample.days.length} trading days{sample.pooled ? ' across all your accounts (copies counted once), since this account has few of its own' : ' on this account'}
            {' '}· average day {money(avgDay)}. Days are replayed as they happened, using daily closes
            {state.intraday && state.hasTrailing ? '; this account trails intraday peaks too, so the real bust risk is somewhat higher' : ''}.
            Past results don&apos;t guarantee future ones.
          </p>
        </>
      )}
    </div>
  )
}
