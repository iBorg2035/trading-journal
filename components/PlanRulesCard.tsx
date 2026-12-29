'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { SESSIONS, sessionHours } from '@/lib/sessions'
import { fmt12 } from '@/lib/sessionClock'
import { isISODate } from '@/lib/weekly'
import { PLAN_RULES_MIGRATION, PLAN_RULES_2_MIGRATION, isMissingPlanRuleColumns, hasPlanRules, type PlanRules } from '@/lib/planRules'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }
const labelStyle = { color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase' as const, letterSpacing: '0.05em' }
const hours = (h: string) => `${fmt12(h.slice(0, 5))}–${fmt12(h.slice(-5))}`

interface Form { blocked: string[]; maxTrades: string; maxLosses: string; from: string; maxLoss: string; wait: string; winStart: string; winEnd: string; skipStart: string; skipEnd: string; flatBy: string }
const toForm = (r: PlanRules | null, today: string): Form => ({
  blocked: r?.blocked_sessions ?? [],
  maxTrades: r?.max_trades_per_day != null ? String(r.max_trades_per_day) : '',
  maxLosses: r?.max_losses_in_row != null ? String(r.max_losses_in_row) : '',
  // No rules saved yet: start checking today, so new rules don't flag old trades.
  // (Saved rules with no date check every trade — the user cleared it on purpose.)
  from: r?.rules_from ?? (hasPlanRules(r) ? '' : today),
  maxLoss: r?.max_loss_per_trade != null ? String(r.max_loss_per_trade) : '',
  wait: r?.reentry_minutes != null ? String(r.reentry_minutes) : '',
  winStart: r?.entry_start ?? '',
  winEnd: r?.entry_end ?? '',
  skipStart: r?.skip_start ?? '',
  skipEnd: r?.skip_end ?? '',
  flatBy: r?.flat_by ?? '',
})
const sameTimes = (a: Form, b: Form) => a.skipStart === b.skipStart && a.skipEnd === b.skipEnd && a.flatBy === b.flatBy
const same = (a: Form, b: Form) =>
  a.maxTrades === b.maxTrades && a.maxLosses === b.maxLosses && a.from === b.from
  && a.maxLoss === b.maxLoss && a.wait === b.wait && a.winStart === b.winStart && a.winEnd === b.winEnd
  && sameTimes(a, b)
  && a.blocked.length === b.blocked.length && a.blocked.every(s => b.blocked.includes(s))

// '' → null; otherwise a whole number 1–99, or undefined when invalid.
const count = (v: string): number | null | undefined => {
  if (v.trim() === '') return null
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 && n <= 99 ? n : undefined
}

// '' → null; otherwise dollars over 0 (cents kept), or undefined when invalid.
const dollars = (v: string): number | null | undefined => {
  if (v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n > 0 && n <= 1_000_000 ? Math.round(n * 100) / 100 : undefined
}
// '' → null; whole minutes 1–240, or undefined when invalid.
const minutes = (v: string): number | null | undefined => {
  if (v.trim() === '') return null
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 && n <= 240 ? n : undefined
}

// Trading Plan → the rules the journal checks on every trade (lib/planRules).
export default function PlanRulesCard({ userId, initial, unavailable, extrasUnavailable = false, loadError, today, accounts }: {
  userId: string
  initial: PlanRules | null
  unavailable: boolean   // migration not run yet
  extrasUnavailable?: boolean // second migration (max loss, wait, window) not run yet
  loadError: string | null
  today: string          // ET trading day (server)
  accounts: { id: string; name: string; daily_loss_limit: number | null; max_contracts: number | null }[]
}) {
  const router = useRouter()
  const [saved, setSaved] = useState(() => toForm(initial, today))
  const [form, setForm] = useState(saved)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [missing, setMissing] = useState(unavailable)
  const [extrasMissing, setExtrasMissing] = useState(extrasUnavailable || unavailable)
  const dirty = !same(form, saved)

  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setForm(f => ({ ...f, [k]: v })); setMsg(null) }
  const toggle = (s: string) => set('blocked', form.blocked.includes(s) ? form.blocked.filter(x => x !== s) : [...form.blocked, s])

  async function save() {
    const maxTrades = count(form.maxTrades), maxLosses = count(form.maxLosses)
    if (maxTrades === undefined || maxLosses === undefined) { setMsg({ ok: false, text: 'Use whole numbers from 1 to 99, or leave the box empty for no limit.' }); return }
    if (form.from && !isISODate(form.from)) { setMsg({ ok: false, text: 'Pick a valid "check trades from" date, or clear it to check every trade.' }); return }
    const maxLoss = dollars(form.maxLoss), wait = minutes(form.wait)
    if (maxLoss === undefined) { setMsg({ ok: false, text: 'Max loss per trade: a dollar amount over 0, or leave it empty.' }); return }
    if (wait === undefined) { setMsg({ ok: false, text: 'Wait after a loss: whole minutes from 1 to 240, or leave it empty.' }); return }
    if (!form.winStart !== !form.winEnd || (form.winStart && form.winStart === form.winEnd)) {
      setMsg({ ok: false, text: 'Entry window: set a start and a different end time, or clear both.' }); return
    }
    if (!form.skipStart !== !form.skipEnd || (form.skipStart && form.skipStart === form.skipEnd)) {
      setMsg({ ok: false, text: 'Hours you skip: set a start and a different end time, or clear both.' }); return
    }
    setSaving(true)
    setMsg(null)
    const { error } = await createClient().from('trading_plan').upsert({
      user_id: userId,
      blocked_sessions: SESSIONS.map(s => s.value).filter(s => form.blocked.includes(s)),
      max_trades_per_day: maxTrades,
      max_losses_in_row: maxLosses,
      rules_from: form.from || null,
      ...(extrasMissing ? {} : {
        max_loss_per_trade: maxLoss,
        reentry_minutes: wait,
        entry_start: form.winStart || null,
        entry_end: form.winEnd || null,
      }),
      // Only when changed, so the other rules still save if this database update is missing.
      ...(sameTimes(form, saved) ? {} : { skip_start: form.skipStart || null, skip_end: form.skipEnd || null, flat_by: form.flatBy || null }),
    }, { onConflict: 'user_id' })
    setSaving(false)
    if (error) {
      if (isMissingPlanRuleColumns(error.message)) {
        if (/max_loss_per_trade|reentry_minutes|entry_start|entry_end/.test(error.message)) setExtrasMissing(true)
        else setMissing(true)
      }
      setMsg({ ok: false, text: `Could not save: ${error.message}` })
      return
    }
    setSaved(form)
    setMsg({ ok: true, text: 'Saved. Every page now checks trades against these rules.' })
    router.refresh() // sidebar session clock + rule cards
  }

  const limited = accounts.filter(a => a.daily_loss_limit != null || a.max_contracts != null)
  const disabled = missing || saving

  return (
    <div className="rounded-xl p-6 space-y-5" style={cardStyle}>
      <div>
        <h3 className="font-semibold mb-1">Rules the journal checks</h3>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          Every trade you log is checked against these. Trades that break one are flagged on Trades, the Dashboard and
          Weekly Review, with what they cost. Nothing is blocked: the journal never touches your orders.
        </p>
      </div>

      {missing && (
        <p className="text-sm rounded-lg px-4 py-3" style={{ background: 'color-mix(in srgb, var(--yellow) 8%, transparent)', border: '1px solid var(--yellow)' }}>
          These rules need a database update first: run <code>{PLAN_RULES_MIGRATION}</code> in the Supabase SQL Editor, then reload this page.
        </p>
      )}
      {loadError && !missing && <p className="text-sm" style={{ color: 'var(--red)' }}>Could not load your rules: {loadError}</p>}

      <fieldset disabled={disabled} className="space-y-5">
        <fieldset>
          <legend style={labelStyle} className="mb-2">Sessions you don&apos;t trade</legend>
          <div className="flex flex-wrap gap-2">
            {SESSIONS.map(s => {
              const on = form.blocked.includes(s.value)
              return (
                <label key={s.value} className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm cursor-pointer"
                  style={{ background: on ? 'color-mix(in srgb, var(--red) 10%, transparent)' : 'var(--bg)', border: `1px solid ${on ? 'var(--red)' : 'var(--border)'}` }}>
                  <input type="checkbox" checked={on} onChange={() => toggle(s.value)} />
                  {s.label} <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{hours(sessionHours(s.value, today))}</span>
                </label>
              )
            })}
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1">
            <label htmlFor="rule-max-trades" style={labelStyle}>Max trades a day</label>
            <input id="rule-max-trades" type="number" min={1} max={99} inputMode="numeric" placeholder="No limit" value={form.maxTrades}
              onChange={e => set('maxTrades', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
          </div>
          <div className="space-y-1">
            <label htmlFor="rule-max-losses" style={labelStyle}>Stop after losses in a row</label>
            <input id="rule-max-losses" type="number" min={1} max={99} inputMode="numeric" placeholder="No limit" value={form.maxLosses}
              onChange={e => set('maxLosses', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
          </div>
          <div className="space-y-1">
            <label htmlFor="rule-from" style={labelStyle}>Check trades from</label>
            <input id="rule-from" type="date" value={form.from} onChange={e => set('from', e.target.value)}
              className="w-full px-3 py-2 text-sm" style={inputStyle} />
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{form.from ? 'Earlier trades aren’t checked against these rules.' : 'Empty: every trade is checked.'}</p>
          </div>
        </div>

        {extrasMissing && !missing && (
          <p className="text-sm rounded-lg px-4 py-3" style={{ background: 'color-mix(in srgb, var(--yellow) 8%, transparent)', border: '1px solid var(--yellow)' }}>
            The three rules below need a database update first: run <code>{PLAN_RULES_2_MIGRATION}</code> in the Supabase SQL Editor, then reload this page.
          </p>
        )}
        <fieldset disabled={extrasMissing} className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1">
            <label htmlFor="rule-max-loss" style={labelStyle}>Max loss per trade ($)</label>
            <input id="rule-max-loss" type="number" min={1} step="any" inputMode="decimal" placeholder="No limit" value={form.maxLoss}
              onChange={e => set('maxLoss', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>A trade that lost more broke it: the stop didn&apos;t hold.</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="rule-wait" style={labelStyle}>Wait after a loss (minutes)</label>
            <input id="rule-wait" type="number" min={1} max={240} inputMode="numeric" placeholder="No wait" value={form.wait}
              onChange={e => set('wait', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>A trade opened sooner after a losing trade closed broke it.</p>
          </div>
          <div className="space-y-1">
            <span style={labelStyle}>Entry window (ET)</span>
            <div className="flex items-center gap-2">
              <input aria-label="Entry window start" type="time" value={form.winStart} onChange={e => set('winStart', e.target.value)}
                className="w-full px-3 py-2 text-sm" style={inputStyle} />
              <span style={{ color: 'var(--text-muted)' }}>–</span>
              <input aria-label="Entry window end" type="time" value={form.winEnd} onChange={e => set('winEnd', e.target.value)}
                className="w-full px-3 py-2 text-sm" style={inputStyle} />
            </div>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Empty: any time. Entries outside it broke it.</p>
          </div>
          <div className="space-y-1">
            <span style={labelStyle}>Hours you skip (ET)</span>
            <div className="flex items-center gap-2">
              <input aria-label="Hours you skip, start" type="time" value={form.skipStart} onChange={e => set('skipStart', e.target.value)}
                className="w-full px-3 py-2 text-sm" style={inputStyle} />
              <span style={{ color: 'var(--text-muted)' }}>–</span>
              <input aria-label="Hours you skip, end" type="time" value={form.skipEnd} onChange={e => set('skipEnd', e.target.value)}
                className="w-full px-3 py-2 text-sm" style={inputStyle} />
            </div>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Entries inside these hours broke it.</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="rule-flat-by" style={labelStyle}>Flat by (ET)</label>
            <input id="rule-flat-by" type="time" value={form.flatBy} onChange={e => set('flatBy', e.target.value)}
              className="w-full px-3 py-2 text-sm" style={inputStyle} />
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>A trade still open then broke it. Only checked on trades with an exit time.</p>
          </div>
        </fieldset>
      </fieldset>

      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
        Also checked on every trade, from each account&apos;s <Link href="/settings" className="underline">Settings</Link>: trades opened after
        the day was past its daily loss limit, and trades over its max contracts
        {limited.length > 0
          ? <> ({limited.map(a => `${a.name}: ${[
              a.daily_loss_limit != null ? `$${Number(a.daily_loss_limit).toLocaleString('en-US')} a day` : '',
              a.max_contracts != null ? `${a.max_contracts} contracts` : '',
            ].filter(Boolean).join(', ')}`).join('; ')}).</>
          : '. None of the accounts shown has either limit set.'}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={!dirty || disabled}
          className="px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--accent)', color: '#000' }}>
          {saving ? 'Saving…' : 'Save rules'}
        </button>
        {msg && <span className="text-sm" role={msg.ok ? undefined : 'alert'} style={{ color: msg.ok ? 'var(--green)' : 'var(--red)' }}>{msg.text}</span>}
      </div>
    </div>
  )
}
