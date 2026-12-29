'use client'

import { useEffect, useId, useRef, useState } from 'react'
import NotesField from '@/components/NotesField'
import { SESSIONS, sessionFor, sessionHours } from '@/lib/sessions'
import { X, Trash2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { FUTURES_POINT_VALUES } from '@/lib/risk'
import type { AssetType, OptionType, Side, BacktestFormData, BacktestTrade } from '@/lib/types'

interface Props {
  onClose: () => void
  onSaved?: () => void
  backtest?: BacktestTrade
  // Fires after the soft-delete (sets deleted_at) actually commits, passing the
  // deleted row back so the parent can remove it from the visible list.
  onDeleted?: (deleted: BacktestTrade) => void
  // Pre-fills date/symbol when opened from Replay, so a hypothetical trade logged
  // while scrubbing a historical day lands on the day actually being looked at.
  initialDate?: string
  initialSymbol?: string
  // From Replay's "Log backtest here": the bar time (ET) and price at the cursor.
  initialTime?: string
  initialEntryPrice?: number
}

const ASSET_TYPES: AssetType[] = ['options', 'futures', 'stocks', 'crypto', 'bets']

// Common futures point values — shared with the trade modal / CSV importer via lib/risk.
const FUTURES_PRESETS = FUTURES_POINT_VALUES

function defaultForm(backtest?: BacktestTrade, initialDate?: string, initialSymbol?: string, initialTime?: string, initialEntryPrice?: number): BacktestFormData {
  if (backtest) {
    return {
      date: backtest.date,
      backtested_on: backtest.backtested_on,
      time: backtest.time ?? '',
      symbol: backtest.symbol,
      asset_type: backtest.asset_type,
      side: backtest.side,
      option_type: backtest.option_type ?? 'call',
      strike: backtest.strike != null ? String(backtest.strike) : '',
      expiration: backtest.expiration ?? '',
      entry_price: String(backtest.entry_price),
      entry_qty: String(backtest.entry_qty),
      exit_price: String(backtest.exit_price),
      exit_qty: String(backtest.exit_qty),
      fees: String(backtest.fees),
      point_value: String(backtest.point_value ?? 1),
      stop_loss: backtest.stop_loss != null ? String(backtest.stop_loss) : '',
      take_profit: backtest.take_profit != null ? String(backtest.take_profit) : '',
      mae_price: backtest.mae_price != null ? String(backtest.mae_price) : '',
      mfe_price: backtest.mfe_price != null ? String(backtest.mfe_price) : '',
      exit_time: backtest.exit_time ?? '',
      session: backtest.session ?? '',
      setup_tags: backtest.setup_tags ?? '',
      strategy: backtest.strategy ?? '',
      playbook: backtest.playbook ?? '',
      notes: backtest.notes ?? '',
    }
  }
  const now = new Date()
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  return {
    date: initialDate ?? localDate,
    backtested_on: localDate,
    time: initialTime ?? '',
    symbol: initialSymbol ?? 'MNQ',
    asset_type: 'futures',
    side: 'long',
    option_type: 'call',
    strike: '',
    expiration: '',
    entry_price: initialEntryPrice != null ? String(initialEntryPrice) : '',
    entry_qty: '1',
    exit_price: '',
    exit_qty: '1',
    fees: '0',
    point_value: initialSymbol ? String(FUTURES_PRESETS[initialSymbol.toUpperCase()] ?? 2) : '2',
    stop_loss: '',
    take_profit: '',
    mae_price: '',
    mfe_price: '',
    exit_time: '',
    session: sessionFor(initialTime, initialDate ?? localDate),
    setup_tags: '',
    strategy: '',
    playbook: '',
    notes: '',
  }
}

function computePnl(form: BacktestFormData) {
  const entry = parseFloat(form.entry_price) || 0
  const exit = parseFloat(form.exit_price) || 0
  const qty = parseFloat(form.exit_qty) || 1
  const pv = parseFloat(form.point_value) || 1
  const fees = parseFloat(form.fees) || 0
  const gross = form.side === 'long'
    ? (exit - entry) * qty * pv
    : (entry - exit) * qty * pv
  return { gross: parseFloat(gross.toFixed(2)), net: parseFloat((gross - fees).toFixed(2)) }
}

export default function BacktestModal({ onClose, onSaved, backtest, onDeleted, initialDate, initialSymbol, initialTime, initialEntryPrice }: Props) {
  const [form, setForm] = useState<BacktestFormData>(defaultForm(backtest, initialDate, initialSymbol, initialTime, initialEntryPrice))
  const [knownTags, setKnownTags] = useState<string[]>([])
  const [knownStrategies, setKnownStrategies] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')
  const lastFuturesPv = useRef<string | null>(null)
  const supabase = createClient()
  const isEditing = !!backtest

  // Vocabulary from past BACKTEST trades only — kept separate from live-trade tags
  // so a strategy name you're still validating doesn't bleed into the real journal's
  // suggestions (and vice versa).
  useEffect(() => {
    let active = true
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user || !active) return
      const { data: vocab } = await supabase
        .from('backtest_trades')
        .select('setup_tags, strategy')
        .eq('user_id', user.id)
        .order('date', { ascending: false })
        .limit(1000)
      if (!active || !vocab) return
      const tagCasings = new Map<string, Map<string, number>>()
      const stratCasings = new Map<string, Map<string, number>>()
      const bump = (m: Map<string, Map<string, number>>, exact: string) => {
        const k = exact.toLowerCase()
        const casings = m.get(k) ?? new Map<string, number>()
        casings.set(exact, (casings.get(exact) ?? 0) + 1)
        m.set(k, casings)
      }
      for (const row of vocab) {
        for (const raw of (row.setup_tags ?? '').split(',')) {
          const t = raw.trim()
          if (t) bump(tagCasings, t)
        }
        const s = (row.strategy ?? '').trim()
        if (s) bump(stratCasings, s)
      }
      const byFreq = (m: Map<string, Map<string, number>>) =>
        [...m.values()]
          .map(casings => {
            let display = '', best = -1, total = 0
            for (const [casing, n] of casings) {
              total += n
              if (n > best) { best = n; display = casing }
            }
            return { display, total }
          })
          .sort((a, b) => b.total - a.total)
          .map(v => v.display)
      setKnownTags(byFreq(tagCasings))
      setKnownStrategies(byFreq(stratCasings))
    })()
    return () => { active = false }
  }, [supabase])

  function set(field: keyof BacktestFormData, value: string) {
    setForm(f => {
      const next = { ...f, [field]: value }
      // Entry time decides the session (ET); pick another button to override.
      if (field === 'time') next.session = sessionFor(value, f.date)
      if (field === 'date' && f.session === sessionFor(f.time, f.date)) next.session = sessionFor(f.time, value)
      if (field === 'symbol' && next.asset_type === 'futures') {
        const preset = FUTURES_PRESETS[value.toUpperCase()]
        if (preset) next.point_value = String(preset)
      }
      if (field === 'asset_type' && value !== f.asset_type) {
        if (f.asset_type === 'futures') lastFuturesPv.current = f.point_value
        if (value === 'futures') {
          const preset = FUTURES_PRESETS[next.symbol.toUpperCase()]
          next.point_value = preset ? String(preset) : (lastFuturesPv.current ?? f.point_value)
        } else if (value === 'options') {
          next.point_value = '100'
        } else {
          next.point_value = '1'
        }
      }
      return next
    })
  }

  const preview = computePnl(form)
  const previewValid = Number.isFinite(parseFloat(form.entry_price)) && Number.isFinite(parseFloat(form.exit_price))

  async function handleSave() {
    if (deleting) return
    if (!form.symbol.trim()) { setError('Symbol is required'); return }
    const entryPrice = parseFloat(form.entry_price)
    const exitPrice = parseFloat(form.exit_price)
    const entryQty = parseFloat(form.entry_qty)
    const exitQty = parseFloat(form.exit_qty)
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) { setError('Entry price is required and must be greater than 0'); return }
    if (!Number.isFinite(exitPrice)) { setError('Exit price is required'); return }
    if (!Number.isFinite(entryQty) || entryQty <= 0) { setError('Entry quantity must be greater than 0'); return }
    if (!Number.isFinite(exitQty) || exitQty <= 0) { setError('Exit quantity must be greater than 0'); return }
    if ((form.asset_type === 'futures' || form.asset_type === 'options') && (!Number.isInteger(entryQty) || !Number.isInteger(exitQty))) {
      setError('Contract quantity must be a whole number'); return
    }
    if (entryQty !== exitQty) { setError('Entry and exit quantity must match'); return }
    if (form.fees.trim() !== '') {
      const feesNum = parseFloat(form.fees)
      if (!Number.isFinite(feesNum)) { setError('Fees must be a number'); return }
      if (feesNum < 0) { setError('Fees must be 0 or greater'); return }
    }
    if (form.time && form.exit_time && form.time < '18:00' && form.exit_time < form.time) {
      setError('Exit time is before entry time — only an entry from 18:00 ET on (Asia) can run past midnight'); return
    }
    const maeNum = form.mae_price.trim() !== '' ? parseFloat(form.mae_price) : null
    const mfeNum = form.mfe_price.trim() !== '' ? parseFloat(form.mfe_price) : null
    const isLong = form.side === 'long'
    if (maeNum != null && Number.isFinite(maeNum) && form.asset_type === 'futures' && entryPrice > 0
        && Math.abs(entryPrice - maeNum) / entryPrice > 0.25) {
      const suggested = isLong ? entryPrice - maeNum : entryPrice + maeNum
      setError(`MAE of ${maeNum} looks like points, not a price — enter the worst PRICE reached (did you mean ${suggested.toFixed(2)}?)`); return
    }
    if (mfeNum != null && Number.isFinite(mfeNum) && form.asset_type === 'futures' && entryPrice > 0
        && Math.abs(mfeNum - entryPrice) / entryPrice > 0.25) {
      const suggested = isLong ? entryPrice + mfeNum : entryPrice - mfeNum
      setError(`MFE of ${mfeNum} looks like points, not a price — enter the best PRICE reached (did you mean ${suggested.toFixed(2)}?)`); return
    }
    setSaving(true)
    setError('')
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setError('Not authenticated'); setSaving(false); return }

    const { gross, net } = computePnl(form)

    const payload: Record<string, unknown> = {
      user_id: user.id,
      date: form.date,
      backtested_on: form.backtested_on || undefined, // blank -> DB default (today)
      time: form.time || null,
      symbol: form.symbol.toUpperCase(),
      asset_type: form.asset_type,
      side: form.side,
      entry_price: parseFloat(form.entry_price) || 0,
      entry_qty: parseFloat(form.entry_qty) || 1,
      exit_price: parseFloat(form.exit_price) || 0,
      exit_qty: parseFloat(form.exit_qty) || 1,
      fees: parseFloat(form.fees) || 0,
      point_value: parseFloat(form.point_value) || 1,
      gross_pnl: gross,
      net_pnl: net,
      stop_loss: form.stop_loss.trim() !== '' && Number.isFinite(parseFloat(form.stop_loss)) ? parseFloat(form.stop_loss) : null,
      take_profit: form.take_profit.trim() !== '' && Number.isFinite(parseFloat(form.take_profit)) ? parseFloat(form.take_profit) : null,
      mae_price: form.mae_price.trim() !== '' && Number.isFinite(parseFloat(form.mae_price)) ? parseFloat(form.mae_price) : null,
      mfe_price: form.mfe_price.trim() !== '' && Number.isFinite(parseFloat(form.mfe_price)) ? parseFloat(form.mfe_price) : null,
      exit_time: form.exit_time || null,
      session: form.session || null,
      setup_tags: form.setup_tags.split(',').map(s => s.trim()).filter(Boolean).join(', ') || null,
      strategy: form.strategy || null,
      playbook: form.playbook || null,
      notes: form.notes || null,
    }
    if (form.asset_type === 'options') {
      payload.option_type = form.option_type
      payload.strike = parseFloat(form.strike) || null
      payload.expiration = form.expiration || null
    } else {
      payload.option_type = null
      payload.strike = null
      payload.expiration = null
    }

    const { error: err } = isEditing
      ? await supabase.from('backtest_trades').update(payload).eq('id', backtest.id)
      : await supabase.from('backtest_trades').insert(payload)

    if (err) {
      setError(err.code === '23505'
        ? 'This backtest is already in your log (same symbol, date, time, side, prices and size).'
        : err.message)
      setSaving(false)
      return
    }

    setSaving(false)
    onSaved?.()
    onClose()
  }

  // Soft-delete: sets deleted_at instead of removing the row, so it's recoverable
  // for an hour via the Recently Deleted panel even across a tab close/reload —
  // a client-side timer can't survive that, so the commit has to be real and
  // server-persisted, not deferred.
  async function handleDelete() {
    if (!backtest || saving || deleting) return
    setDeleting(true)
    const { error: err } = await supabase.from('backtest_trades').update({ deleted_at: new Date().toISOString() }).eq('id', backtest.id)
    setDeleting(false)
    if (err) { setError(err.message); return }
    onDeleted?.(backtest)
    onClose()
  }

  const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }
  const labelStyle = { color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase' as const, letterSpacing: '0.05em' }
  const sectionStyle = { borderTop: '1px solid var(--border)', paddingTop: 16, marginTop: 4 }

  const titleId = useId()

  function safeClose() {
    if (!saving && !deleting) onClose()
  }

  // Escape closes from anywhere while open (it used to need focus inside the overlay),
  // still through the same in-flight guard as safeClose().
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving && !deleting) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [saving, deleting, onClose])

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !saving && !deleting) { handleSave() }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.7)' }} onClick={safeClose} onKeyDown={handleKeyDown}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative flex flex-col w-full max-w-lg max-h-[90vh] rounded-xl overflow-hidden" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }} onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
          <h2 id={titleId} className="font-semibold text-lg">{isEditing ? 'Edit Backtest Trade' : 'New Backtest Trade'}</h2>
          <button onClick={safeClose} aria-label="Close" className="p-1 rounded hover:opacity-70"><X size={18} /></button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 px-6 py-5 space-y-5">
          <p className="text-xs px-3 py-2 rounded-lg" style={{ background: 'color-mix(in srgb, var(--blue) 10%, transparent)', color: 'var(--blue)' }}>
            Hypothetical trade against historical data — kept fully separate from your live prop-eval trades.
          </p>

          {/* Asset type tabs */}
          <div className="flex gap-1 p-1 rounded-lg" style={{ background: 'var(--bg)' }}>
            {ASSET_TYPES.map(t => (
              <button key={t} onClick={() => set('asset_type', t)}
                className="flex-1 py-1.5 rounded-md text-xs font-semibold uppercase tracking-wider transition-colors"
                style={{ background: form.asset_type === t ? 'var(--accent)' : 'transparent', color: form.asset_type === t ? '#000' : 'var(--text-muted)' }}>
                {t}
              </button>
            ))}
          </div>

          {/* Options type */}
          {form.asset_type === 'options' && (
            <div className="flex gap-1 p-1 rounded-lg" style={{ background: 'var(--bg)' }}>
              {(['call', 'put', 'spread'] as OptionType[]).map(t => (
                <button key={t} onClick={() => set('option_type', t)}
                  className="flex-1 py-1.5 rounded-md text-xs font-semibold uppercase tracking-wider transition-colors"
                  style={{ background: form.option_type === t ? 'var(--accent)' : 'transparent', color: form.option_type === t ? '#000' : 'var(--text-muted)' }}>
                  {t}
                </button>
              ))}
            </div>
          )}

          {/* When the backtest was done — separate from the market day being replayed */}
          <div className="space-y-1">
            <label style={labelStyle}>Backtested on</label>
            <input type="date" value={form.backtested_on} onChange={e => set('backtested_on', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>The day you did this replay session (counts toward your daily goal).</p>
          </div>

          {/* Contract */}
          <div className="space-y-3">
            <p style={labelStyle}>Contract</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label style={labelStyle}>Replayed date (market day)</label>
                <input type="date" value={form.date} onChange={e => set('date', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
              <div className="space-y-1">
                <label style={labelStyle}>Entry Time</label>
                <input type="time" value={form.time} onChange={e => set('time', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label style={labelStyle}>Symbol</label>
                <input type="text" autoFocus value={form.symbol} onChange={e => set('symbol', e.target.value)} placeholder="e.g. MNQ, SPY" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                <div className="flex gap-1 pt-1">
                  {(['MNQ', 'ES', 'GC', 'MGC'] as const).map(s => (
                    <button key={s} onClick={() => set('symbol', s)}
                      className="px-2 py-0.5 rounded-full text-xs font-semibold transition-colors"
                      style={{
                        background: form.symbol.toUpperCase() === s ? 'var(--accent)' : 'var(--bg)',
                        color: form.symbol.toUpperCase() === s ? '#000' : 'var(--text-muted)',
                        border: '1px solid var(--border)',
                      }}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <label style={labelStyle}>Exit Time</label>
                <input type="time" value={form.exit_time} onChange={e => set('exit_time', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
            </div>
            {/* Session */}
            <div className="space-y-1">
              <label style={labelStyle}>Session</label>
              <div className="flex flex-wrap gap-1">
                {SESSIONS.map(({ value, label }) => (
                  <button key={value} title={`${label} ${sessionHours(value, form.date)} ET`} onClick={() => set('session', form.session === value ? '' : value)}
                    className="flex-1 py-1.5 rounded-md text-xs font-semibold transition-colors"
                    style={{ background: form.session === value ? 'var(--accent)' : 'var(--bg)', color: form.session === value ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {form.asset_type === 'options' && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label style={labelStyle}>Strike</label>
                  <input type="number" value={form.strike} onChange={e => set('strike', e.target.value)} placeholder="450" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
                <div className="space-y-1">
                  <label style={labelStyle}>Expiration</label>
                  <input type="date" value={form.expiration} onChange={e => set('expiration', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
              </div>
            )}
          </div>

          {/* Side */}
          <div className="space-y-2" style={sectionStyle}>
            <p style={labelStyle}>Side</p>
            <div className="flex rounded-lg overflow-hidden" style={{ border: '1px solid var(--border)' }}>
              {(['long', 'short'] as Side[]).map(s => (
                <button key={s} onClick={() => set('side', s)}
                  className="flex-1 py-2.5 text-sm font-semibold uppercase transition-colors"
                  style={{ background: form.side === s ? (s === 'long' ? 'var(--green)' : 'var(--red)') : 'transparent', color: form.side === s ? '#000' : 'var(--text-muted)' }}>
                  {s}
                </button>
              ))}
            </div>
          </div>

          {/* Execution */}
          <div className="space-y-3" style={sectionStyle}>
            <p style={labelStyle}>Execution</p>
            <div>
              <label style={labelStyle}>Entry</label>
              <div className="grid grid-cols-2 gap-3 mt-1">
                <div className="space-y-1">
                  <label style={{ ...labelStyle, fontSize: 10 }}>QTY</label>
                  <input type="number" value={form.entry_qty} onChange={e => set('entry_qty', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
                <div className="space-y-1">
                  <label style={{ ...labelStyle, fontSize: 10 }}>Price</label>
                  <input type="number" step="0.01" value={form.entry_price} onChange={e => set('entry_price', e.target.value)} placeholder="0.00" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
              </div>
            </div>
            <div>
              <label style={labelStyle}>Exit</label>
              <div className="grid grid-cols-2 gap-3 mt-1">
                <div className="space-y-1">
                  <label style={{ ...labelStyle, fontSize: 10 }}>QTY</label>
                  <input type="number" value={form.exit_qty} onChange={e => set('exit_qty', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
                <div className="space-y-1">
                  <label style={{ ...labelStyle, fontSize: 10 }}>Price</label>
                  <input type="number" step="0.01" value={form.exit_price} onChange={e => set('exit_price', e.target.value)} placeholder="0.00" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label style={labelStyle}>Fees</label>
                <input type="number" step="0.01" min="0" value={form.fees} onChange={e => set('fees', e.target.value)} placeholder="0.00" className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
              {form.asset_type === 'futures' && (
                <div className="space-y-1">
                  <label style={labelStyle}>Point Value ($)</label>
                  <div className="flex gap-2">
                    <input type="number" step="0.01" value={form.point_value} onChange={e => set('point_value', e.target.value)} placeholder="5" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                    <span className="px-3 py-2 text-xs rounded-lg flex items-center" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      {FUTURES_PRESETS[form.symbol.toUpperCase()] ? 'auto' : 'manual'}
                    </span>
                  </div>
                </div>
              )}
              {form.asset_type === 'options' && (
                <div className="space-y-1">
                  <label style={labelStyle}>Contract Multiplier</label>
                  <input type="number" step="1" value={form.point_value} onChange={e => set('point_value', e.target.value)} placeholder="100" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
              )}
            </div>

            {/* Risk Management */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label style={labelStyle}>Stop Loss</label>
                <input type="number" step="0.01" value={form.stop_loss} onChange={e => set('stop_loss', e.target.value)} placeholder="0.00" className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
              <div className="space-y-1">
                <label style={labelStyle}>Take Profit</label>
                <input type="number" step="0.01" value={form.take_profit} onChange={e => set('take_profit', e.target.value)} placeholder="0.00" className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
            </div>

            {/* MAE / MFE */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label style={labelStyle}>Worst Price (MAE)</label>
                <input type="number" step="0.01" value={form.mae_price} onChange={e => set('mae_price', e.target.value)} placeholder="price reached against you" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                {(() => {
                  const mae = parseFloat(form.mae_price), entry = parseFloat(form.entry_price)
                  const qty = parseFloat(form.exit_qty) || 1
                  const pv = parseFloat(form.point_value) || 1
                  if (!Number.isFinite(mae) || !Number.isFinite(entry)) return null
                  const adverse = (form.side === 'long' ? entry - mae : mae - entry) * qty * pv
                  return adverse < 0
                    ? <p className="text-xs" style={{ color: 'var(--yellow)' }}>on the favorable side of entry — never went against you</p>
                    : <p className="text-xs" style={{ color: 'var(--text-muted)' }}>= ${adverse.toFixed(2)} against you</p>
                })()}
              </div>
              <div className="space-y-1">
                <label style={labelStyle}>Best Price (MFE)</label>
                <input type="number" step="0.01" value={form.mfe_price} onChange={e => set('mfe_price', e.target.value)} placeholder="price reached in your favor" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                {(() => {
                  const mfe = parseFloat(form.mfe_price), entry = parseFloat(form.entry_price)
                  const qty = parseFloat(form.exit_qty) || 1
                  const pv = parseFloat(form.point_value) || 1
                  if (!Number.isFinite(mfe) || !Number.isFinite(entry)) return null
                  const favorable = (form.side === 'long' ? mfe - entry : entry - mfe) * qty * pv
                  return favorable < 0
                    ? <p className="text-xs" style={{ color: 'var(--yellow)' }}>on the adverse side of entry — never ran in your favor</p>
                    : <p className="text-xs" style={{ color: 'var(--text-muted)' }}>= ${favorable.toFixed(2)} in your favor</p>
                })()}
              </div>
            </div>

            {/* P&L + R-Multiple Preview */}
            {previewValid && (
              <div className="px-4 py-3 rounded-lg space-y-2" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                <div className="flex items-center justify-between">
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Net P&L</span>
                  <span className="font-semibold" style={{ color: preview.net >= 0 ? 'var(--green)' : 'var(--red)' }}>
                    {preview.net >= 0 ? '+' : ''}${preview.net.toFixed(2)}
                  </span>
                </div>
                {form.stop_loss && form.entry_price && (() => {
                  const entry = parseFloat(form.entry_price)
                  const sl = parseFloat(form.stop_loss)
                  const pv = parseFloat(form.point_value) || 1
                  const qty = parseFloat(form.exit_qty) || 1
                  const risk = Math.abs(entry - sl) * qty * pv
                  const rMultiple = risk > 0 ? preview.net / risk : 0
                  const wrongSide = form.side === 'long' ? sl >= entry : sl <= entry
                  return (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>R-Multiple (risk: ${risk.toFixed(2)})</span>
                        <span className="font-semibold" style={{ color: rMultiple >= 0 ? 'var(--green)' : 'var(--red)' }}>
                          {rMultiple >= 0 ? '+' : ''}{rMultiple.toFixed(2)}R
                        </span>
                      </div>
                      {wrongSide && (
                        <p className="text-xs" style={{ color: 'var(--yellow)' }}>
                          Stop is {form.side === 'long' ? 'above' : 'below'} entry for a {form.side} — if that&apos;s a trailed stop, fine; if it&apos;s your initial stop, the R-multiple is off.
                        </p>
                      )}
                    </>
                  )
                })()}
              </div>
            )}
          </div>

          {/* Reflect */}
          <div className="space-y-3" style={sectionStyle}>
            <p style={labelStyle}>Reflect</p>
            <div className="space-y-1">
              <label style={labelStyle}>Setup Tags</label>
              <input type="text" value={form.setup_tags} onChange={e => set('setup_tags', e.target.value)} placeholder="e.g. vwap-reclaim, with-trend, A+" className="w-full px-3 py-2 text-sm" style={inputStyle} />
              {(() => {
                const parts = form.setup_tags.split(',')
                const fragment = (parts[parts.length - 1] ?? '').trim().toLowerCase()
                const done = parts.slice(0, -1).map(s => s.trim().toLowerCase()).filter(Boolean)
                const suggestions = knownTags.filter(t => {
                  const k = t.toLowerCase()
                  if (done.includes(k) || k === fragment) return false
                  return fragment ? k.includes(fragment) : true
                }).slice(0, 8)
                if (suggestions.length === 0) return null
                const addTag = (tag: string) => {
                  const fragmentIsComplete = fragment !== '' && knownTags.some(t => t.toLowerCase() === fragment)
                  const base = (fragmentIsComplete ? parts : parts.slice(0, -1)).map(s => s.trim()).filter(Boolean)
                  set('setup_tags', [...base, tag].join(', ') + ', ')
                }
                return (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {suggestions.map(tag => (
                      <button key={tag} onClick={() => addTag(tag)}
                        className="px-2 py-0.5 rounded-full text-xs transition-colors hover:opacity-80"
                        style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                        + {tag}
                      </button>
                    ))}
                  </div>
                )
              })()}
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Comma-separated — past backtest tags appear as you type</p>
            </div>
            <div className="space-y-1">
              <label style={labelStyle}>Strategy</label>
              <input type="text" list="backtest-strategy-options" value={form.strategy} onChange={e => set('strategy', e.target.value)} placeholder="e.g. ORB, VWAP reclaim" className="w-full px-3 py-2 text-sm" style={inputStyle} />
              <datalist id="backtest-strategy-options">
                {knownStrategies.map(s => <option key={s} value={s} />)}
              </datalist>
            </div>
            <div className="space-y-1">
              <label style={labelStyle}>Playbook / Rule Being Tested</label>
              <input type="text" value={form.playbook} onChange={e => set('playbook', e.target.value)} placeholder="what rule or idea is this validating?" className="w-full px-3 py-2 text-sm" style={inputStyle} />
            </div>
            <div className="space-y-1">
              <label style={labelStyle}>Notes</label>
              <NotesField value={form.notes} onChange={v => set('notes', v)} rows={3} placeholder="What did you learn from this setup?" className="w-full px-3 py-2 text-sm resize-none" style={inputStyle} />
            </div>
          </div>

          {error && <p className="text-sm" style={{ color: 'var(--red)' }}>{error}</p>}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 shrink-0" style={{ borderTop: '1px solid var(--border)' }}>
          <div>
            {isEditing && !confirmDelete && (
              <button onClick={() => setConfirmDelete(true)} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm transition-opacity hover:opacity-70" style={{ color: 'var(--red)', border: '1px solid var(--red)' }}>
                <Trash2 size={14} /> Delete
              </button>
            )}
            {isEditing && confirmDelete && (
              <div className="flex items-center gap-2">
                <span className="text-sm" style={{ color: 'var(--text-muted)' }}>Sure?</span>
                <button onClick={handleDelete} disabled={saving || deleting} className="px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--red)', color: '#fff' }}>
                  {deleting ? 'Deleting...' : 'Yes, delete'}
                </button>
                <button onClick={() => setConfirmDelete(false)} className="px-4 py-2 rounded-lg text-sm" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                  Cancel
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-3">
            <button onClick={safeClose} className="px-5 py-2 rounded-lg text-sm transition-opacity hover:opacity-70" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
              Cancel
            </button>
            <button onClick={handleSave} disabled={saving || deleting} className="px-5 py-2 rounded-lg text-sm font-semibold transition-opacity disabled:opacity-50" style={{ background: 'var(--accent)', color: '#000' }}>
              {saving ? 'Saving...' : isEditing ? 'Update Backtest' : 'Save Backtest'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
