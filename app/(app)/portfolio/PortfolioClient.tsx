'use client'

import { useMemo, useState } from 'react'
import { Briefcase } from 'lucide-react'
import { isOpenTrade } from '@/lib/types'

interface PortfolioTrade {
  id: string
  date: string
  symbol: string
  asset_type: string
  side: string
  entry_price: number
  exit_price: number | null
  entry_qty: number
  exit_qty: number | null
  fees: number
  net_pnl: number | null
  gross_pnl: number | null
}

const fmt = (n: number) => `${n >= 0 ? '+' : '-'}$${Math.abs(n).toFixed(2)}`

export default function PortfolioClient({ trades }: { trades: PortfolioTrade[] }) {
  // Captured once — the purity rule (correctly) bans Date.now() during render.
  const [renderedAt] = useState(() => Date.now())
  const openPositions = useMemo(() => trades.filter(t => isOpenTrade(t)), [trades])
  const closed = useMemo(() => trades.filter(t => !isOpenTrade(t)), [trades])

  // Per-symbol performance across closed trades.
  const bySymbol = useMemo(() => {
    const map: Record<string, { count: number; wins: number; pnl: number; fees: number }> = {}
    for (const t of closed) {
      if (!map[t.symbol]) map[t.symbol] = { count: 0, wins: 0, pnl: 0, fees: 0 }
      map[t.symbol].count++
      map[t.symbol].pnl += t.net_pnl ?? 0
      map[t.symbol].fees += t.fees ?? 0
      if ((t.net_pnl ?? 0) > 0) map[t.symbol].wins++
    }
    return Object.entries(map)
      .map(([symbol, d]) => ({
        symbol,
        count: d.count,
        winRate: (d.wins / d.count) * 100,
        pnl: d.pnl,
        fees: d.fees,
        avg: d.pnl / d.count,
      }))
      .sort((a, b) => b.pnl - a.pnl)
  }, [closed])

  // Per-asset-type rollup.
  const byAsset = useMemo(() => {
    const map: Record<string, { count: number; pnl: number }> = {}
    for (const t of closed) {
      if (!map[t.asset_type]) map[t.asset_type] = { count: 0, pnl: 0 }
      map[t.asset_type].count++
      map[t.asset_type].pnl += t.net_pnl ?? 0
    }
    return Object.entries(map).map(([asset, d]) => ({ asset, ...d })).sort((a, b) => b.pnl - a.pnl)
  }, [closed])

  const maxAbsPnl = Math.max(...bySymbol.map(s => Math.abs(s.pnl)), 1)
  const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }

  if (trades.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-96 text-center">
        <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4" style={cardStyle}>
          <Briefcase size={28} style={{ color: 'var(--green)' }} />
        </div>
        <h2 className="text-xl font-semibold mb-2">No trades yet</h2>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Your open positions and per-symbol performance will show here.
        </p>
      </div>
    )
  }

  const ageDays = (date: string) => {
    const ms = renderedAt - new Date(`${date}T12:00:00`).getTime()
    return Math.max(0, Math.floor(ms / 86400000))
  }

  return (
    <div className="space-y-6">
      {/* Open positions */}
      <div className="rounded-xl overflow-hidden" style={cardStyle}>
        <div className="flex items-center justify-between px-6 py-4" style={{ borderBottom: '1px solid var(--border)' }}>
          <h3 className="font-semibold text-sm">Open Positions</h3>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{openPositions.length} open</span>
        </div>
        {openPositions.length === 0 ? (
          <p className="px-6 py-6 text-sm" style={{ color: 'var(--text-muted)' }}>
            Flat — no open positions. Tick &quot;Position still open&quot; in the trade modal to journal a position at entry.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                {['Opened', 'Symbol', 'Side', 'Qty', 'Entry', 'Held'].map(h => (
                  <th key={h} className="px-6 py-3 text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {openPositions.map(t => (
                <tr key={t.id} style={{ borderBottom: '1px solid var(--border)' }}>
                  <td className="px-6 py-3 text-xs" style={{ color: 'var(--text-muted)' }}>{t.date}</td>
                  <td className="px-6 py-3 font-semibold">{t.symbol}</td>
                  <td className="px-6 py-3">
                    <span className="text-xs font-semibold uppercase" style={{ color: t.side === 'long' ? 'var(--green)' : 'var(--red)' }}>{t.side}</span>
                  </td>
                  <td className="px-6 py-3">{t.entry_qty}</td>
                  <td className="px-6 py-3">${t.entry_price}</td>
                  <td className="px-6 py-3 text-xs" style={{ color: 'var(--text-muted)' }}>
                    {ageDays(t.date) === 0 ? 'today' : `${ageDays(t.date)}d`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Per-asset rollup */}
      {byAsset.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {byAsset.map(a => (
            <div key={a.asset} className="rounded-xl p-5" style={cardStyle}>
              <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{a.asset}</p>
              <p className="text-xl font-semibold" style={{ color: a.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(a.pnl)}</p>
              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{a.count} closed trade{a.count > 1 ? 's' : ''}</p>
            </div>
          ))}
        </div>
      )}

      {/* Per-symbol performance */}
      {bySymbol.length > 0 && (
        <div className="rounded-xl p-6" style={cardStyle}>
          <h3 className="font-semibold text-sm mb-4">Performance by Symbol</h3>
          <div className="space-y-2">
            {bySymbol.map(s => (
              <div key={s.symbol} className="flex items-center gap-3">
                <span className="text-sm font-semibold w-16 shrink-0">{s.symbol}</span>
                <div className="flex-1 h-8 rounded relative" style={{ background: 'var(--bg)' }}>
                  <div
                    className="absolute top-0 h-full rounded"
                    style={{
                      width: `${Math.min(Math.abs(s.pnl) / maxAbsPnl * 100, 100)}%`,
                      background: s.pnl >= 0 ? 'rgba(74,222,128,0.25)' : 'rgba(248,113,113,0.25)',
                      left: s.pnl >= 0 ? 0 : undefined,
                      right: s.pnl < 0 ? 0 : undefined,
                    }}
                  />
                  <div className="absolute inset-0 flex items-center px-2 justify-between">
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {s.count} trades · {s.winRate.toFixed(0)}% WR · avg {fmt(s.avg)} · fees ${s.fees.toFixed(2)}
                    </span>
                    <span className="text-xs font-semibold" style={{ color: s.pnl >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(s.pnl)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
