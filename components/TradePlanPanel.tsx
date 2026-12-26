'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { ListChecks } from 'lucide-react'
import { clockOf } from '@/lib/orbLive'
import { edgeLabel } from '@/lib/edges'
import { DIP, DIP_STOP, DIP_TARGET, dipLevels, MOVE, moveLevels, RULES, toTick, usd, type Fill, type PlanView, type RuleId, type RuleState } from '@/lib/tradePlan'
import { limitsFrom, moveRisk, overLimit, riskLabel, sizeOf, withSize, type Limits } from '@/supabase/functions/market-signals/planRisk'

// The two back-tested MNQ trades (lib/tradePlan.ts) with today's levels, for trading live. The
// journal's prices run about 10 minutes behind, so the levels come from the 9:30 open, which can
// be typed in from a live chart; what the rule then did fills in from the feed.
const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }
const px = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pts = (x: number) => `${Math.round(x).toLocaleString('en-US')} points`
const money = (x: number) => `${x < 0 ? '−' : '+'}$${Math.abs(x).toLocaleString('en-US')}`
const plain = (x: number) => `$${Math.round(x).toLocaleString('en-US')}`
const dayName = (d: string, weekday = true) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { ...(weekday ? { weekday: 'short' as const } : {}), month: 'short', day: 'numeric', timeZone: 'UTC' })
const KEY = 'tj_plan_open'

export type PlanResponse = PlanView & { feedError?: string | null; limits?: Limits }

function Levels({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="mt-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-3 py-1" style={{ borderTop: '1px solid var(--border)' }}>
          <dt style={muted}>{k}</dt><dd className="font-medium tabular-nums text-right">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

function Warning({ text }: { text: string | null }) {
  return text && (
    <p className="text-sm mt-2 rounded-md px-3 py-2" role="alert" style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid var(--red)' }}>
      <b style={{ color: 'var(--red)' }}>Warning:</b> {text}
    </p>
  )
}

const HOW = { stop: 'stopped out', target: 'hit the target', time: 'out on time' }
function FillText({ fill, lastBar, limits }: { fill: Fill; lastBar: number | null; limits: Limits }) {
  const head = `${fill.side > 0 ? 'Long' : 'Short'} ${px(fill.entry)} at ${clockOf(fill.entryT)}`
  const n = sizeOf(limits), m = usd(fill.points, n)
  return fill.exit
    ? <p className="text-sm mt-2">{head}, {HOW[fill.exit]} at {clockOf(fill.exitT!)} ({px(fill.price)}): <b>{money(m)}</b> {withSize(n)} after costs.</p>
    : (
      <>
        <Warning text={overLimit(fill.entry, fill.stop, limits)} />
        <p className="text-sm mt-2">On: {head}. <b>{money(m)}</b> {withSize(n)} as of {lastBar ? clockOf(lastBar) : ''}.</p>
        <Levels rows={[['Stop', px(fill.stop)], ...(fill.target !== null ? [['Target', px(fill.target)] as [string, ReactNode]] : []), ['Out by', fill.target !== null ? 'noon' : '4:00 pm']]} />
      </>
    )
}

function Rule({ id, when, contracts: n, children }: { id: RuleId; when: string; contracts: number; children: ReactNode }) {
  const r = RULES[id]
  return (
    <div className="rounded-lg p-4" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
      <div className="flex items-baseline justify-between gap-2"><h4 className="font-medium text-sm">{r.name}</h4><span className="text-xs" style={muted}>{when}</span></div>
      {children}
      <p className="text-xs mt-3" style={muted}>
        Back test since 2021, {withSize(n)}: {money(Math.round(r.avgUsd * n))} a trade, won {r.winPct}% of {r.trades}, worst losing stretch {plain(r.worstDropUsd * n)}.
      </p>
    </div>
  )
}

const closed = (s: RuleState, view: PlanResponse) =>
  s.state === 'off' || s.state === 'none' ? <p className="text-sm mt-2"><b>No trade:</b> {s.reason}.</p>
    : s.state === 'on' || s.state === 'done' ? <FillText fill={s.fill} lastBar={view.lastBar} limits={view.limits ?? 'unread'} /> : null

type LimitArgs = Parameters<typeof limitsFrom>
// `limits`: what the levels are checked against, as the page loaded it (null: it couldn't be read).
export default function TradePlanPanel({ limits }: { limits: { accounts: LimitArgs[0]; plan: LimitArgs[1]; trades: LimitArgs[2] } | null }) {
  const [view, setView] = useState<PlanResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [typed, setTyped] = useState('')

  useEffect(() => {
    let alive = true
    const load = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const res = await fetch('/api/market/trade-plan', { cache: 'no-store' })
        const body = await res.json()
        if (!alive) return
        if (!res.ok) { setError(body?.error ?? `error ${res.status}`); return }
        setView(body); setError(null)
      } catch { if (alive) setError('could not reach the journal') }
    }
    load()
    const id = setInterval(load, 60_000)
    document.addEventListener('visibilitychange', load)
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', load) }
  }, [])

  // A typed open belongs to one day only.
  const day = view?.base.day
  useEffect(() => {
    if (!day) return
    let v = ''
    try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (s?.day === day && typeof s.value === 'string') v = s.value } catch { /* storage off */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage can only be read after mount
    setTyped(v)
  }, [day])
  const onType = (value: string) => {
    setTyped(value)
    try { localStorage.setItem(KEY, JSON.stringify({ day, value })) } catch { /* storage off */ }
  }

  const checked = view && { ...view, limits: limits ? limitsFrom(limits.accounts, limits.plan, limits.trades, view.base.day) : 'unread' as const }
  return <TradePlanCard view={checked} error={error} typed={typed} onType={onType} />
}

// '26,010.25' -> 26010.25; null when it isn't a price.
export function parseOpen(s: string): number | null {
  const x = Number(s.replace(/[,\s]/g, ''))
  return s.trim() && Number.isFinite(x) && x > 0 ? toTick(x) : null
}

// The card itself, given a view (also rendered directly by tests and previews).
export function TradePlanCard({ view, error, typed, onType }: { view: PlanResponse | null; error: string | null; typed: string; onType: (v: string) => void }) {
  if (!view && !error) return null
  const b = view?.base
  const { big_move: move, high_dip: dip } = view?.rules ?? {}
  const mine = parseOpen(typed)
  const ref = view?.open ?? view?.price ?? null
  const far = mine !== null && ref !== null && Math.abs(mine - ref) > 0.03 * ref
  const open = mine !== null && !far ? mine : view?.open ?? null
  const live = !!view?.today && !b?.off
  const contracts = sizeOf(view?.limits ?? 'unread')
  const pending = move?.state === 'waiting' || dip?.state === 'waiting' || dip?.state === 'armed'

  const moveBody = () => {
    if (!view || !b || !move || b.normal === null) return null
    if (move.state !== 'waiting') return closed(move, view)
    const need = MOVE * b.normal
    const l = open !== null ? moveLevels(open, b.normal) : null
    const risk = moveRisk(b.normal, open, view.limits ?? 'unread')
    return (
      <>
        <Warning text={risk.warning} />
        <p className="text-sm mt-2">At 10:30, if price is {pts(need)} or more from the 9:30 open, enter in that direction.</p>
        <Levels rows={l ? [
          ['Long if at or above', px(l.long)], ['Short if at or below', px(l.short)], ['Stop (the 9:30 open)', px(l.stop)],
          ['Out by', '4:00 pm (no target)'], [riskLabel(view.limits ?? 'unread'), risk.risk],
        ] : [['Stop', 'the 9:30 open'], ['Out by', '4:00 pm (no target)'], [riskLabel(view.limits ?? 'unread'), risk.risk]]} />
        {risk.note && <p className="text-xs mt-2" style={muted}>{risk.note}</p>}
      </>
    )
  }

  const dipBody = () => {
    if (!view || !b || !dip || b.normal === null || b.prevHigh === null) return null
    if (dip.state !== 'waiting' && dip.state !== 'armed') return closed(dip, view)
    if (open !== null && open > b.prevHigh) return <p className="text-sm mt-2"><b>No trade:</b> it opened above yesterday’s high ({px(b.prevHigh)}).</p>
    const l = open !== null ? dipLevels(open, b.normal) : null
    return (
      <>
        <Warning text={overLimit(DIP_STOP, 0, view.limits ?? 'unread')} />
        <p className="text-sm mt-2">
          {view.highTaken ? `The overnight has traded above yesterday’s high (${px(b.prevHigh)}).`
            : `Only if the overnight trades above yesterday’s high (${px(b.prevHigh)}).${view.lastBar ? ` It hasn’t as of ${clockOf(view.lastBar)}.` : ''}`}
          {dip.state === 'waiting' ? ' It must also open at or below that high and stay there for the first minute.' : ' The buy order would be working now.'}
        </p>
        <Levels rows={l ? [
          ['Buy limit, 9:31 to 11:30', px(l.entry)], ['Stop', px(l.stop)], ['Target', px(l.target)],
          ['Cancel if it trades above', px(b.prevHigh)], ['Out by', 'noon'], [riskLabel(view.limits ?? 'unread'), plain(usd(DIP_STOP, contracts))],
        ] : [
          ['Buy limit, 9:31 to 11:30', `${pts(DIP * b.normal)} below the open`], ['Stop', `${DIP_STOP} points below entry`],
          ['Target', `${DIP_TARGET} points above entry`], ['Cancel if it trades above', px(b.prevHigh)],
          ['Out by', 'noon'], [riskLabel(view.limits ?? 'unread'), plain(usd(DIP_STOP, contracts))],
        ]} />
      </>
    )
  }

  return (
    <section className="rounded-xl p-5 mb-6" style={card} aria-labelledby="trade-plan">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h3 id="trade-plan" className="font-semibold flex items-center gap-2">
          <ListChecks size={16} style={{ color: '#a78bfa' }} /> MNQ trade plan{b ? `: ${view!.today ? 'today' : dayName(b.day)}` : ''}
        </h3>
        {view?.price != null && view.lastBar && <p className="text-sm tabular-nums">{px(view.price)} <span className="text-xs" style={muted}>at {clockOf(view.lastBar)} ET (delayed)</span></p>}
      </div>
      {error && <p className="text-sm mt-2" role="alert">Trade plan unavailable{view ? ', showing the last one loaded' : ''}: {error}</p>}
      {view?.feedError && !b?.off && <p className="text-sm mt-2" role="alert">Today’s prices aren’t loading ({view.feedError}). Type the 9:30 open to get the levels, and follow your own chart.</p>}

      {b?.off && <p className="text-sm mt-2"><b>No trades {view!.today ? 'today' : dayName(b.day)}:</b> {b.off}.</p>}

      {b && !b.off && b.normal !== null && (
        <>
          <p className="text-sm mt-1" style={muted}>A normal day is {pts(b.normal)} right now (9:30 to 4:00, average of the last 20 days).</p>
          {live && pending && (
            <div className="mt-3 flex items-center gap-2 flex-wrap text-sm">
              <label htmlFor="plan-open" className="font-medium">9:30 open</label>
              <input id="plan-open" inputMode="decimal" value={typed} onChange={e => onType(e.target.value)} placeholder={view!.open !== null ? px(view!.open) : 'from your chart'}
                className="w-32 px-2 py-1 rounded tabular-nums" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }} />
              <span className="text-xs" style={muted}>
                {far ? `That’s more than 3% from the last price (${px(ref!)}), so it isn’t used. Check it.`
                  : typed.trim() && mine === null ? 'That isn’t a price.'
                    : mine !== null && view!.open !== null && Math.abs(mine - view!.open) >= 1 ? `Using yours. The feed says ${px(view!.open)}: check which contract you’re on.`
                      : view!.open !== null ? 'From the feed. Type your own to override it.' : 'Type it at 9:30 for exact levels. The feed fills it in at about 9:41.'}
              </span>
            </div>
          )}
          <div className="grid gap-3 mt-3 md:grid-cols-2">
            <Rule id="big_move" when="10:30 to 4:00 ET" contracts={contracts}>{moveBody()}</Rule>
            <Rule id="high_dip" when="9:31 to noon ET" contracts={contracts}>{dipBody()}</Rule>
          </div>
        </>
      )}

      {view && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer" style={muted}>What the rules did{view.past.from ? ` since ${dayName(view.past.from, false)}` : ''} ({view.past.trades.length} {view.past.trades.length === 1 ? 'trade' : 'trades'}, {withSize(contracts)})</summary>
          {view.past.trades.length ? (
            <ul className="mt-1">
              {view.past.trades.map(t => (
                <li key={t.day + t.rule} className="flex justify-between gap-3 py-1" style={{ borderTop: '1px solid var(--border)' }}>
                  <span>{dayName(t.day)} · {RULES[t.rule].name} · {t.fill.side > 0 ? 'long' : 'short'}, {HOW[t.fill.exit!]}</span>
                  <span className="tabular-nums font-medium">{money(usd(t.fill.points, contracts))}</span>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1" style={muted}>Neither rule traded.</p>}
        </details>
      )}
      <p className="text-xs mt-3" style={muted}>
        Prices here run about 10 minutes behind, so time entries and exits from your own chart. The journal places no orders.
        Neither rule is proven: the better one had about a 13% chance of looking this good by luck. If you take one, tag the trade
        “{edgeLabel(RULES.big_move.edge)}” or “{edgeLabel(RULES.high_dip.edge)}” under Edge and the Edges page keeps your real results.
      </p>
    </section>
  )
}
