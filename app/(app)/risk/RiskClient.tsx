'use client'

import { useMemo, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { Shield, AlertTriangle, TrendingDown, Target, Settings as SettingsIcon } from 'lucide-react'
import { Area, Line, ComposedChart, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts'
import { computeAccountStatus, type RiskTrade } from '@/lib/risk'
import type { AccountSettings } from '@/lib/types'

const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`
const signed = (n: number) => `${n >= 0 ? '+' : '-'}$${Math.abs(n).toFixed(2)}`

function Bar({ pct, color }: { pct: number; color: string }) {
  return (
    <div className="h-2.5 rounded-full overflow-hidden" style={{ background: 'var(--bg)' }}>
      <div className="h-full rounded-full transition-all" style={{ width: `${Math.max(0, Math.min(pct, 1)) * 100}%`, background: color }} />
    </div>
  )
}

export default function RiskClient({ trades, account, configured }: { trades: RiskTrade[]; account: AccountSettings; configured: boolean }) {
  // Only the daily section depends on "today". Use a client-only flag (hydration-safe,
  // no setState-in-effect) so the local calendar day is the client's, not the server's
  // (UTC). On the server we compute against the epoch — date-independent figures
  // (balance, trailing drawdown) are identical, and today's P&L resolves on the client.
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false)
  const status = useMemo(
    () => computeAccountStatus(trades, account, mounted ? new Date() : new Date(0)),
    [trades, account, mounted],
  )

  const tooltipStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }
  const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }

  if (!configured) {
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-96 text-center">
        <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4" style={cardStyle}>
          <Shield size={28} style={{ color: 'var(--green)' }} />
        </div>
        <h2 className="text-xl font-semibold mb-2">Set up your risk profile</h2>
        <p className="text-sm mb-6 max-w-md" style={{ color: 'var(--text-muted)' }}>
          Add your account size, daily loss limit, and trailing drawdown to unlock the circuit breaker,
          drawdown tracker, and position-sizing calculator.
        </p>
        <Link href="/settings" className="px-6 py-2.5 rounded-lg text-sm font-semibold" style={{ background: 'var(--green)', color: '#000' }}>
          Configure Risk Profile
        </Link>
      </div>
    )
  }

  const ddCushionColor = status.cushionPct > 0.5 ? 'var(--green)' : status.cushionPct > 0.25 ? '#facc15' : 'var(--red)'

  return (
    <div className="space-y-6">
      {/* Breach banners */}
      {status.trailingBreached && (
        <div className="rounded-xl px-5 py-4 flex items-center gap-3" style={{ background: 'rgba(248,113,113,0.12)', border: '1px solid var(--red)' }}>
          <AlertTriangle size={20} style={{ color: 'var(--red)' }} />
          <div>
            <p className="font-semibold" style={{ color: 'var(--red)' }}>Trailing drawdown breached</p>
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Balance has fallen to or below the drawdown floor of {money(status.drawdownFloor)}.</p>
          </div>
        </div>
      )}
      {mounted && status.dailyLimitBreached && (
        <div className="rounded-xl px-5 py-4 flex items-center gap-3" style={{ background: 'rgba(248,113,113,0.12)', border: '1px solid var(--red)' }}>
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
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Start {money(status.startingBalance)}</p>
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
                : status.dailyLimitBreached ? { background: 'rgba(248,113,113,0.15)', color: 'var(--red)' }
                : (status.dailyLossUsedPct ?? 0) >= 0.8 ? { background: 'rgba(250,204,21,0.15)', color: '#facc15' }
                : { background: 'rgba(74,222,128,0.12)', color: 'var(--green)' }
            }>
              {!mounted ? '—' : status.dailyLimitBreached ? 'BREACHED' : (status.dailyLossUsedPct ?? 0) >= 0.8 ? 'CAUTION' : 'OK'}
            </span>
          </div>
          {mounted ? (
            <>
              <Bar pct={status.dailyLossUsedPct ?? 0} color={status.dailyLimitBreached ? 'var(--red)' : (status.dailyLossUsedPct ?? 0) >= 0.8 ? '#facc15' : 'var(--green)'} />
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

      {/* Trailing drawdown tracker */}
      {status.hasTrailing && (
        <div className="rounded-xl p-6" style={cardStyle}>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold flex items-center gap-2"><TrendingDown size={15} /> Trailing Drawdown</h3>
            <div className="flex items-center gap-2">
              {account.trailing_mode === 'eod' && (
                <span className="text-xs px-2 py-1 rounded-full font-semibold" style={{ background: 'rgba(250,204,21,0.15)', color: '#facc15' }} title="Floor recalculates at end of day, not after every trade">EOD</span>
              )}
              {status.trailingLocked && (
                <span className="text-xs px-2 py-1 rounded-full font-semibold" style={{ background: 'rgba(96,165,250,0.15)', color: '#60a5fa' }}>LOCKED AT START</span>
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

      {/* Profit target */}
      {status.hasProfitTarget && mounted && (
        <div className="rounded-xl p-6" style={cardStyle}>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold flex items-center gap-2"><Target size={15} /> Daily Profit Target</h3>
            {status.dailyProfitHit && <span className="text-xs px-2 py-1 rounded-full font-semibold" style={{ background: 'rgba(74,222,128,0.12)', color: 'var(--green)' }}>REACHED</span>}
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
            <ComposedChart data={status.equityCurve}>
              <defs>
                <linearGradient id="eqRisk" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#4ade80" stopOpacity={0.15} />
                  <stop offset="95%" stopColor="#4ade80" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} width={70} domain={['auto', 'auto']} tickFormatter={v => `$${v}`} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => [`$${Number(v).toFixed(2)}`, name === 'equity' ? 'Equity' : 'Floor']} />
              <ReferenceLine y={status.startingBalance} stroke="#6b7280" strokeDasharray="3 3" />
              <Area type="monotone" dataKey="equity" stroke="#4ade80" strokeWidth={2} fill="url(#eqRisk)" />
              {status.hasTrailing && <Line type="stepAfter" dataKey="floor" stroke="#f87171" strokeWidth={1.5} dot={false} strokeDasharray="4 2" />}
            </ComposedChart>
          </ResponsiveContainer>
          <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
            Green is your equity; the dashed red step line is the trailing-drawdown floor that fails the account if touched.
          </p>
        </div>
      )}

      <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
        <SettingsIcon size={13} />
        <span>Numbers come from your <Link href="/settings" className="underline">risk profile</Link>. Trailing drawdown is computed from realized closed-trade equity.</span>
      </div>
    </div>
  )
}
