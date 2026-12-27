'use client'

import { dayAxis, withIndex } from '@/lib/chartAxis'
import { axisUsd, signedUsd, usd } from '@/lib/format'
import { useMemo, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { Shield, AlertTriangle, TrendingDown, Target, Settings as SettingsIcon, Calculator } from 'lucide-react'
import { Area, Line, ComposedChart, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts'
import { computeAccountStatus, computePositionSize, DAILY_LOSS_WARN_PCT, FUTURES_POINT_VALUES, tradeRiskLimit, type RiskPayout, type RiskTrade } from '@/lib/risk'
import type { AccountSettings } from '@/lib/types'
import PassOdds, { type OddsSample } from '@/components/PassOdds'

const money = usd
const signed = signedUsd

function Bar({ pct, color }: { pct: number; color: string }) {
  return (
    <div className="h-2.5 rounded-full overflow-hidden" style={{ background: 'var(--bg)' }}>
      <div className="h-full rounded-full transition-all" style={{ width: `${Math.max(0, Math.min(pct, 1)) * 100}%`, background: color }} />
    </div>
  )
}

export default function RiskClient({ trades, payouts = [], account, configured, odds, maxLoss = null, planFailed = false }: {
  trades: RiskTrade[]
  payouts?: RiskPayout[]
  account: AccountSettings
  configured: boolean
  odds?: OddsSample
  maxLoss?: number | null // the Trading Plan's max loss per trade
  planFailed?: boolean    // it couldn't be read, so no size is suggested
}) {
  // Only the daily section depends on "today". Use a client-only flag (hydration-safe,
  // no setState-in-effect) so the local calendar day is the client's, not the server's
  // (UTC). On the server we compute against the epoch — date-independent figures
  // (balance, trailing drawdown) are identical, and today's P&L resolves on the client.
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false)
  const status = useMemo(
    () => computeAccountStatus(trades, account, mounted ? new Date() : new Date(0), payouts),
    [trades, account, mounted, payouts],
  )
  const riskCurve = useMemo(() => withIndex(status.equityCurve), [status.equityCurve])
  const riskAxis = useMemo(() => dayAxis(status.equityCurve), [status.equityCurve])

  // Position-sizing calculator (the empty state promises one — it lived only inside
  // the trade modal until now). Pure client state; sized on starting balance like the
  // modal, standard for prop accounts where you don't compound an eval — and never for
  // more than the Trading Plan's max loss per trade.
  const [calcEntry, setCalcEntry] = useState('')
  const [calcStop, setCalcStop] = useState('')
  const [calcPv, setCalcPv] = useState('2') // MNQ default
  const calcLimit = tradeRiskLimit(account.starting_balance, account.risk_per_trade_pct, maxLoss)
  const calcSize = planFailed ? null : computePositionSize(
    { balance: account.starting_balance, riskPct: account.risk_per_trade_pct, maxContracts: account.max_contracts, maxLoss },
    parseFloat(calcEntry), parseFloat(calcStop), parseFloat(calcPv) || 1,
  )

  const tooltipStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }
  const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }

  if (!configured) {
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-96 text-center">
        <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4" style={cardStyle}>
          <Shield size={28} style={{ color: 'var(--accent)' }} />
        </div>
        <h2 className="text-xl font-semibold mb-2">Set up your risk profile</h2>
        <p className="text-sm mb-6 max-w-md" style={{ color: 'var(--text-muted)' }}>
          Add your account size, daily loss limit, and trailing drawdown to unlock the circuit breaker,
          drawdown tracker, and position-sizing calculator.
        </p>
        <Link href="/settings" className="px-6 py-2.5 rounded-lg text-sm font-semibold" style={{ background: 'var(--accent)', color: '#000' }}>
          Configure Risk Profile
        </Link>
      </div>
    )
  }

  const ddCushionColor = status.cushionPct > 0.5 ? 'var(--green)' : status.cushionPct > 0.25 ? 'var(--yellow)' : 'var(--red)'

  return (
    <div className="space-y-6">
      {/* Breach banners */}
      {status.trailingBreached && (
        <div className="rounded-xl px-5 py-4 flex items-center gap-3" style={{ background: 'color-mix(in srgb, var(--red) 12%, transparent)', border: '1px solid var(--red)' }}>
          <AlertTriangle size={20} style={{ color: 'var(--red)' }} />
          <div>
            <p className="font-semibold" style={{ color: 'var(--red)' }}>Trailing drawdown breached</p>
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Balance has fallen to or below the drawdown floor of {money(status.drawdownFloor)}.</p>
          </div>
        </div>
      )}
      {mounted && status.dailyLimitBreached && (
        <div className="rounded-xl px-5 py-4 flex items-center gap-3" style={{ background: 'color-mix(in srgb, var(--red) 12%, transparent)', border: '1px solid var(--red)' }}>
          <AlertTriangle size={20} style={{ color: 'var(--red)' }} />
          <div>
            <p className="font-semibold" style={{ color: 'var(--red)' }}>Daily loss limit hit — stop trading</p>
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Today&apos;s P&amp;L is {signed(status.todayPnl)} against a {money(status.dailyLossLimit ?? 0)} limit.</p>
          </div>
        </div>
      )}

      {/* Account summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="rounded-xl p-5" style={cardStyle}>
          <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>Account Balance</p>
          <p className="text-2xl font-semibold">{money(status.balance)}</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
            Start {money(status.startingBalance)}
            {status.totalPayouts > 0 && <> · <Link href="/payouts" className="underline">{money(status.totalPayouts)} paid out</Link></>}
          </p>
        </div>
        <div className="rounded-xl p-5" style={cardStyle}>
          <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>Total P&amp;L</p>
          <p className="text-2xl font-semibold" style={{ color: status.totalPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{signed(status.totalPnl)}</p>
          {account.prop_firm && <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{account.prop_firm}</p>}
        </div>
        <div className="rounded-xl p-5" style={cardStyle}>
          <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>High-Water Mark</p>
          <p className="text-2xl font-semibold">{money(status.highWaterMark)}</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Peak equity</p>
        </div>
        <div className="rounded-xl p-5" style={cardStyle}>
          <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>Today&apos;s P&amp;L</p>
          <p className="text-2xl font-semibold" style={{ color: !mounted ? 'var(--text-muted)' : status.todayPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>
            {mounted ? signed(status.todayPnl) : '—'}
          </p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Realized, today</p>
        </div>
      </div>

      {/* Daily loss limit circuit breaker */}
      {status.hasDailyLimit && (
        <div className="rounded-xl p-6" style={cardStyle}>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold flex items-center gap-2"><Shield size={15} /> Daily Loss-Limit Circuit Breaker</h3>
            <span className="text-xs px-2 py-1 rounded-full font-semibold" style={
              !mounted ? { background: 'var(--bg)', color: 'var(--text-muted)' }
                : status.dailyLimitBreached ? { background: 'color-mix(in srgb, var(--red) 15%, transparent)', color: 'var(--red)' }
                : (status.dailyLossUsedPct ?? 0) >= DAILY_LOSS_WARN_PCT ? { background: 'color-mix(in srgb, var(--yellow) 15%, transparent)', color: 'var(--yellow)' }
                : { background: 'color-mix(in srgb, var(--green) 12%, transparent)', color: 'var(--green)' }
            }>
              {!mounted ? '—' : status.dailyLimitBreached ? 'BREACHED' : (status.dailyLossUsedPct ?? 0) >= DAILY_LOSS_WARN_PCT ? 'CAUTION' : 'OK'}
            </span>
          </div>
          {mounted ? (
            <>
              <Bar pct={status.dailyLossUsedPct ?? 0} color={status.dailyLimitBreached ? 'var(--red)' : (status.dailyLossUsedPct ?? 0) >= DAILY_LOSS_WARN_PCT ? 'var(--yellow)' : 'var(--green)'} />
              <div className="flex justify-between mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                <span>Used {(Math.min(status.dailyLossUsedPct ?? 0, 1) * 100).toFixed(0)}% of {money(status.dailyLossLimit ?? 0)}</span>
                <span>{money(status.dailyLossRemaining ?? 0)} of room left today</span>
              </div>
            </>
          ) : (
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Calculating today&apos;s usage…</p>
          )}
        </div>
      )}

      {/* Position-sizing calculator */}
      <div className="rounded-xl p-6" style={cardStyle}>
        <h3 className="text-sm font-semibold flex items-center gap-2 mb-1"><Calculator size={15} /> Position Sizing</h3>
        {planFailed ? (
          <p className="text-xs mb-4" style={{ color: 'var(--yellow)' }}>Couldn&apos;t load your plan&apos;s max loss per trade. Reload the page to size a trade.</p>
        ) : (
          <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>
            Up to {money(calcLimit.dollars)} a trade ({calcLimit.fromPlan
              ? 'the max loss in your Trading Plan'
              : `${account.risk_per_trade_pct}% of $${account.starting_balance.toLocaleString('en-US')}`})
            {account.max_contracts ? ` · max ${account.max_contracts} contracts` : ''}
          </p>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Entry</label>
            <input type="number" step="0.25" value={calcEntry} onChange={e => setCalcEntry(e.target.value)} placeholder="24600" className="px-3 py-2 text-sm w-28 rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          </div>
          <div className="space-y-1">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Stop</label>
            <input type="number" step="0.25" value={calcStop} onChange={e => setCalcStop(e.target.value)} placeholder="24580" className="px-3 py-2 text-sm w-28 rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          </div>
          <div className="space-y-1">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>$/pt</label>
            <input type="number" step="0.5" value={calcPv} onChange={e => setCalcPv(e.target.value)} className="px-3 py-2 text-sm w-20 rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          </div>
          <div className="flex gap-1 pb-0.5">
            {(['MNQ', 'MES', 'NQ', 'ES'] as const).map(s => (
              <button key={s} onClick={() => setCalcPv(String(FUTURES_POINT_VALUES[s]))}
                className="px-2 py-1.5 rounded text-xs font-semibold"
                style={{ background: parseFloat(calcPv) === FUTURES_POINT_VALUES[s] ? 'var(--accent)' : 'var(--bg)', color: parseFloat(calcPv) === FUTURES_POINT_VALUES[s] ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                {s}
              </button>
            ))}
          </div>
          <div className="ml-auto text-right">
            {calcSize ? (
              <>
                <p className="text-2xl font-semibold">{calcSize.contracts} <span className="text-sm font-normal" style={{ color: 'var(--text-muted)' }}>{calcSize.contracts === 1 ? 'contract' : 'contracts'}</span></p>
                {calcSize.contracts === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--yellow)' }}>
                    {calcSize.stopPoints} pts · 1 contract would risk {money(calcSize.riskPerContract)}, over your {money(calcSize.riskDollars)} limit
                  </p>
                ) : (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {calcSize.stopPoints} pts · {money(calcSize.riskPerContract)}/contract · {money(calcSize.atRisk)} at risk before fees
                    {calcSize.cappedByMax ? ` · capped from ${calcSize.uncappedContracts}` : ''}
                  </p>
                )}
              </>
            ) : !planFailed && (
              <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Enter entry &amp; stop</p>
            )}
          </div>
        </div>
      </div>

      {/* Trailing drawdown tracker */}
      {status.hasTrailing && (
        <div className="rounded-xl p-6" style={cardStyle}>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold flex items-center gap-2"><TrendingDown size={15} /> Trailing Drawdown</h3>
            <div className="flex items-center gap-2">
              {account.trailing_mode === 'eod' && (
                <span className="text-xs px-2 py-1 rounded-full font-semibold" style={{ background: 'color-mix(in srgb, var(--yellow) 15%, transparent)', color: 'var(--yellow)' }} title="Floor recalculates at end of day, not after every trade">EOD</span>
              )}
              {status.trailingLocked && (
                <span className="text-xs px-2 py-1 rounded-full font-semibold" style={{ background: 'color-mix(in srgb, var(--blue) 15%, transparent)', color: 'var(--blue)' }}>LOCKED AT START</span>
              )}
            </div>
          </div>
          <Bar pct={status.cushionPct} color={ddCushionColor} />
          <div className="flex justify-between mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <span>Floor {money(status.drawdownFloor)}</span>
            <span style={{ color: ddCushionColor, fontWeight: 600 }}>{money(status.cushion)} cushion</span>
            <span>HWM {money(status.highWaterMark)}</span>
          </div>
          <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
            You can lose <span style={{ color: ddCushionColor, fontWeight: 600 }}>{money(Math.max(0, status.cushion))}</span> more before the account fails.
            {status.trailingLocked && ' The floor has locked at your starting balance and no longer trails.'}
          </p>
        </div>
      )}

      {/* Pass / bust odds (Monte Carlo). After mount only: EOD balances settle on the
          client's clock, and the odds text must match between server and client. */}
      {/* Hidden once the floor was hit or the eval expired: odds of passing an account
          the firm already failed would mislead. */}
      {odds && mounted && !status.trailingBreached && !odds.expired && (status.hasTrailing || odds.profitTarget != null) && (
        <PassOdds sample={odds} state={{
          startingBalance: status.startingBalance, balance: status.balance, highWaterMark: status.highWaterMark,
          totalPayouts: status.totalPayouts, drawdownFloor: status.drawdownFloor, cushion: status.cushion,
          hasTrailing: status.hasTrailing, trailing: account.trailing_drawdown, locksAtInitial: account.trailing_locks_at_initial,
          lockOffset: account.trailing_lock_offset ?? 0, intraday: account.trailing_mode !== 'eod',
        }} />
      )}

      {/* Profit target */}
      {status.hasProfitTarget && mounted && (
        <div className="rounded-xl p-6" style={cardStyle}>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold flex items-center gap-2"><Target size={15} /> Daily Profit Target</h3>
            {status.dailyProfitHit && <span className="text-xs px-2 py-1 rounded-full font-semibold" style={{ background: 'color-mix(in srgb, var(--green) 12%, transparent)', color: 'var(--green)' }}>REACHED</span>}
          </div>
          <Bar pct={(status.dailyProfitTarget ? status.todayPnl / status.dailyProfitTarget : 0)} color="var(--green)" />
          <div className="flex justify-between mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <span>{signed(status.todayPnl)} today</span>
            <span>Target {money(status.dailyProfitTarget ?? 0)}</span>
          </div>
        </div>
      )}

      {/* Equity vs drawdown floor */}
      {status.equityCurve.length > 0 && (
        <div className="rounded-xl p-6" style={cardStyle}>
          <h3 className="text-sm font-semibold mb-4">Equity vs Drawdown Floor</h3>
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={riskCurve}>
              <defs>
                <linearGradient id="eqRisk" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--green)" stopOpacity={0.15} />
                  <stop offset="95%" stopColor="var(--green)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis {...riskAxis.xAxis} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={70} domain={['auto', 'auto']} tickFormatter={axisUsd} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={riskAxis.label} formatter={(v, name) => [usd(Number(v)), name === 'equity' ? 'Equity' : 'Floor']} />
              <ReferenceLine y={status.startingBalance} stroke="var(--text-muted)" strokeDasharray="3 3" />
              <Area type="monotone" dataKey="equity" stroke="var(--green)" strokeWidth={2} fill="url(#eqRisk)" />
              {status.hasTrailing && <Line type="stepAfter" dataKey="floor" stroke="var(--red)" strokeWidth={1.5} dot={false} strokeDasharray="4 2" />}
            </ComposedChart>
          </ResponsiveContainer>
          <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
            Green is your equity; the dashed red step line is the trailing-drawdown floor that fails the account if touched.
          </p>
        </div>
      )}

      <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
        <SettingsIcon size={13} />
        <span>
          Numbers come from your <Link href="/settings" className="underline">risk profile</Link>. Trailing drawdown uses
          realized closed-trade equity{account.trailing_mode !== 'eod' ? ', plus journaled MAE/MFE prices to approximate unrealized intraday peaks and dips' : ''}.
        </span>
      </div>
    </div>
  )
}
