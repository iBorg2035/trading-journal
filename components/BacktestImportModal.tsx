'use client'

import { useState, useRef, useId, useEffect } from 'react'
import { X, Upload, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { FUTURES_POINT_VALUES } from '@/lib/risk'
import { parseCSV } from '@/lib/csv'
import { sessionFor } from '@/lib/sessions'
import { backtestDupKeys, isReplayOrdersExport, parseReplayOrders, replayOrderSymbols, type ParsedRow, type ParseResult } from '@/lib/replayOrders'

// Parses TradingView's Strategy Tester "List of trades" export — a fundamentally
// different shape from the live-trade importer's one-row-per-trade CSV: each trade
// is TWO rows (an "Entry ..." row and an "Exit ..." row) sharing a "Trade number",
// with no symbol column at all (the export is scoped to one instrument/chart).
// Replay Trading's "orders" export (one row per order) is handled by lib/replayOrders.

function norm(h: string): string {
  return h.toLowerCase().replace(/[()]/g, '').trim().replace(/\s+/g, '_')
}

function normalizeHeaders(headers: string[]): Map<string, number> {
  const map = new Map<string, number>()
  const aliases: Record<string, string[]> = {
    trade_number: ['trade_number', 'trade_#', '#'],
    type: ['type'],
    datetime: ['date_and_time', 'date/time', 'datetime', 'date_time'],
    signal: ['signal'],
    price: ['price_usd', 'price'],
    qty: ['size_qty', 'qty', 'quantity', 'contracts'],
    net_pnl: ['net_pnl_usd', 'net_pnl', 'pnl_usd', 'net_p&l_usd', 'profit'],
    fav_usd: ['favorable_excursion_usd', 'mfe_usd', 'favorable_excursion'],
    adv_usd: ['adverse_excursion_usd', 'mae_usd', 'adverse_excursion'],
    commission: ['commission_usd', 'commission'],
  }
  const normalized = headers.map(norm)
  for (const [field, names] of Object.entries(aliases)) {
    for (const name of names) {
      const idx = normalized.indexOf(name)
      if (idx !== -1) { map.set(field, idx); break }
    }
  }
  return map
}

// "YYYY-MM-DD HH:MM" (space or 'T' separated) -> { date, time }. Assumes the export's
// chart timezone is America/New_York, same as this app's Replay candle data — flagged
// in the UI copy so the user can catch it if their chart used a different timezone.
function splitDateTime(raw: string): { date: string; time: string } | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})(:\d{2})?$/.exec(raw.trim())
  if (!m) return null
  return { date: m[1], time: `${m[2].padStart(2, '0')}:${m[3]}${m[4] ?? ''}` }
}

function num(v: string): number | null {
  if (v === undefined || v === '') return null
  const s = v.replace(/[$,\s]/g, '')
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null
  const n = parseFloat(s)
  return Number.isFinite(n) ? n : null
}

function parseRows(csvRows: string[][], headerMap: Map<string, number>, pointValue: number): ParseResult {
  const warnings: string[] = []
  const errors: string[] = []
  const get = (row: string[], field: string): string => {
    const idx = headerMap.get(field)
    return idx !== undefined && idx < row.length ? row[idx] : ''
  }

  // Group by trade number — the file lists an Exit row then an Entry row for each
  // trade (in that order), so pairing must key off "Trade number", not row position.
  const groups = new Map<string, { row: string[]; lineNum: number }[]>()
  const order: string[] = []
  for (let i = 0; i < csvRows.length; i++) {
    const row = csvRows[i]
    const lineNum = i + 2
    const tn = get(row, 'trade_number')
    if (!tn) { errors.push(`Row ${lineNum}: missing trade number`); continue }
    if (!groups.has(tn)) { groups.set(tn, []); order.push(tn) }
    groups.get(tn)!.push({ row, lineNum })
  }

  const rows: ParsedRow[] = []
  for (const tn of order) {
    const entries = groups.get(tn)!
    if (entries.length !== 2) {
      errors.push(`Trade ${tn}: expected 2 rows (entry + exit), found ${entries.length} — skipped (partial fills/scale-ins aren't representable)`)
      continue
    }
    const [a, b] = entries
    const aType = get(a.row, 'type').toLowerCase()
    const bType = get(b.row, 'type').toLowerCase()
    const entryRec = aType.includes('entry') ? a : bType.includes('entry') ? b : null
    const exitRec = aType.includes('exit') ? a : bType.includes('exit') ? b : null
    if (!entryRec || !exitRec) {
      errors.push(`Trade ${tn}: could not identify an entry/exit pair from Type values "${get(a.row, 'type')}" / "${get(b.row, 'type')}" — skipped`)
      continue
    }
    const entryType = get(entryRec.row, 'type').toLowerCase()
    const side = entryType.includes('short') ? 'short' : entryType.includes('long') ? 'long' : null
    if (!side) {
      errors.push(`Trade ${tn}: could not determine side from Type "${get(entryRec.row, 'type')}" — skipped`)
      continue
    }

    const entryDT = splitDateTime(get(entryRec.row, 'datetime'))
    const exitDT = splitDateTime(get(exitRec.row, 'datetime'))
    if (!entryDT || !exitDT) {
      errors.push(`Trade ${tn}: could not parse "Date and time" — skipped`)
      continue
    }

    const entryPrice = num(get(entryRec.row, 'price'))
    const exitPrice = num(get(exitRec.row, 'price'))
    if (entryPrice == null || exitPrice == null) {
      errors.push(`Trade ${tn}: missing/invalid price — skipped`)
      continue
    }
    // Same rule as the manual BacktestModal form; a non-positive entry would also
    // skew the MAE/MFE price reconstruction below.
    if (entryPrice <= 0) {
      errors.push(`Trade ${tn}: entry price must be greater than 0 — skipped`)
      continue
    }

    const entryQty = num(get(entryRec.row, 'qty')) ?? 1
    const exitQty = num(get(exitRec.row, 'qty')) ?? entryQty
    if (entryQty <= 0) {
      errors.push(`Trade ${tn}: quantity must be greater than 0 — skipped`)
      continue
    }
    if (entryQty !== exitQty) {
      warnings.push(`Trade ${tn}: entry qty (${entryQty}) ≠ exit qty (${exitQty}); using entry qty for both`)
    }

    // Overnight detection — the same-day validation in BacktestModal would otherwise
    // reject an exit time that's numerically "before" the entry time.
    const session = sessionFor(entryDT.time, entryDT.date) || null

    // Adverse/Favorable excursion arrive as DOLLAR amounts already scaled by qty —
    // divide back out to points, then apply directionally to recover a PRICE level
    // (this app stores MAE/MFE as prices reached, not dollars).
    const favUsd = num(get(entryRec.row, 'fav_usd'))
    const advUsdRaw = num(get(entryRec.row, 'adv_usd'))
    const advUsd = advUsdRaw != null ? Math.abs(advUsdRaw) : null
    const isLong = side === 'long'
    // A genuinely zero excursion is a real, meaningful value (the trade never moved
    // against/in-favor at all) — only a missing column should produce null, not a
    // parsed 0. Dropping true zeros here would silently discard that "never wiggled"
    // information as if the column had been absent.
    const mfe_price = favUsd != null
      ? parseFloat((isLong ? entryPrice + favUsd / (entryQty * pointValue) : entryPrice - favUsd / (entryQty * pointValue)).toFixed(2))
      : null
    const mae_price = advUsd != null
      ? parseFloat((isLong ? entryPrice - advUsd / (entryQty * pointValue) : entryPrice + advUsd / (entryQty * pointValue)).toFixed(2))
      : null

    // The exit Signal often names the bracket leg that closed the trade — cheap to
    // recover the actual stop/target price from it when unambiguous.
    const exitSignal = get(exitRec.row, 'signal')
    const exitSignalLower = exitSignal.toLowerCase()
    const take_profit = exitSignalLower.includes('take profit') || exitSignalLower.includes('target') ? exitPrice : null
    const stop_loss = exitSignalLower.includes('stop') ? exitPrice : null

    const entrySignal = get(entryRec.row, 'signal')
    const notes = [entrySignal && `Entry: ${entrySignal}`, exitSignal && `Exit: ${exitSignal}`].filter(Boolean).join('. ') || null

    rows.push({
      tradeNumber: tn,
      date: entryDT.date,
      time: entryDT.time,
      side,
      entry_price: entryPrice,
      exit_price: exitPrice,
      entry_qty: entryQty,
      exit_qty: entryQty,
      exit_time: exitDT.time,
      session,
      stop_loss,
      take_profit,
      mae_price,
      mfe_price,
      notes,
      statedNetPnl: num(get(entryRec.row, 'net_pnl')),
      fileCommission: Math.abs(num(get(entryRec.row, 'commission')) ?? 0) + Math.abs(num(get(exitRec.row, 'commission')) ?? 0),
    })
  }

  return { rows, warnings, errors }
}

// Fees: TradingView's own commission when the export has one; otherwise the
// per-contract round-trip rate entered in the importer (Bar Replay exports show $0,
// which would make every backtest look better than live trading).
function computePnl(row: ParsedRow, pointValue: number, feePerContract: number): { gross: number; fees: number; net: number } {
  const gross = row.side === 'long'
    ? (row.exit_price - row.entry_price) * row.exit_qty * pointValue
    : (row.entry_price - row.exit_price) * row.exit_qty * pointValue
  const fees = row.fileCommission > 0 ? row.fileCommission : feePerContract * row.exit_qty
  const r2 = (n: number) => Math.round(n * 100) / 100
  return { gross: r2(gross), fees: r2(fees), net: r2(gross - fees) }
}

// Best-effort symbol guess from the export filename (TradingView exports carry no
// symbol column) — e.g. "Replay_Trading_CME_MINI_MNQ1_20260712.csv" -> "MNQ".
function guessSymbol(filename: string): string {
  const tokens = filename.replace(/\.[^.]+$/, '').split(/[^A-Za-z0-9]+/)
  for (const t of tokens) {
    const root = t.toUpperCase().replace(/\d+$/, '')
    if (root && FUTURES_POINT_VALUES[root] != null) return root
  }
  return 'MNQ'
}

// `onViewImported` (from the Backtest page) jumps the list to the session just imported.
export default function BacktestImportModal({ onClose, onViewImported }: { onClose: () => void; onViewImported?: (backtestedOn: string) => void }) {
  const supabase = createClient()
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)
  const [csvRows, setCsvRows] = useState<string[][] | null>(null)
  const [headerMap, setHeaderMap] = useState<Map<string, number> | null>(null)
  // Set instead of headerMap when the file is a Replay Trading orders export.
  const [orderHeaders, setOrderHeaders] = useState<string[] | null>(null)
  const [symbol, setSymbol] = useState('MNQ')
  const [pointValue, setPointValue] = useState('2')
  const [importing, setImporting] = useState(false)
  const [done, setDone] = useState<{ count: number; dupes: number } | null>(null)
  const [error, setError] = useState('')

  const pv = parseFloat(pointValue) || 1
  // Round-trip commission per contract (Tradovate via Apex: $1.04). Applied only when
  // the export carries no commission of its own.
  const [feePerContract, setFeePerContract] = useState('1.04')
  // The day you did this replay session (not the market day replayed). Today by default.
  const [backtestedOn, setBacktestedOn] = useState(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  const fpc = Math.max(0, parseFloat(feePerContract) || 0)
  // parseRows runs during render (it's derived from state, not memoized behind an
  // effect) — an uncaught exception here would hit the route error boundary and
  // replace the whole page (losing the upload) instead of showing a message. Contain it.
  let parsed: ParseResult | null = null
  if (csvRows && (headerMap || orderHeaders)) {
    try {
      parsed = orderHeaders ? parseReplayOrders(orderHeaders, csvRows) : parseRows(csvRows, headerMap!, pv)
    } catch (e) {
      parsed = { rows: [], warnings: [], errors: [`Could not parse this file: ${e instanceof Error ? e.message : 'unknown error'}. Please share this file so the importer can be fixed.`] }
    }
  }

  function processFile(file: File) {
    setError('')
    setCsvRows(null)
    setHeaderMap(null)
    setOrderHeaders(null)
    if (file.size === 0) {
      setError('This file is empty (0 bytes) — TradingView exported nothing. Export the replay session’s orders or "List of trades" instead.')
      return
    }
    const guessed = guessSymbol(file.name)
    setSymbol(guessed)
    setPointValue(String(FUTURES_POINT_VALUES[guessed] ?? 2))
    const reader = new FileReader()
    reader.onerror = () => setError('Could not read the file — try again, or check it isn’t corrupted.')
    reader.onload = () => {
      try {
        const text = reader.result as string
        const rows = parseCSV(text)
        if (rows.length < 2) { setError('CSV must have a header row and at least one data row'); return }
        const headers = rows[0]
        if (isReplayOrdersExport(headers)) {
          const symbols = replayOrderSymbols(headers, rows.slice(1))
          if (symbols.length > 1) {
            setError(`This file has orders for more than one symbol (${symbols.join(', ')}). Export one symbol at a time.`)
            return
          }
          if (symbols[0]) {
            setSymbol(symbols[0])
            setPointValue(String(FUTURES_POINT_VALUES[symbols[0]] ?? 1))
          }
          setOrderHeaders(headers)
          setCsvRows(rows.slice(1))
          return
        }
        const hMap = normalizeHeaders(headers)
        if (!hMap.has('trade_number') || !hMap.has('type') || !hMap.has('datetime') || !hMap.has('price')) {
          setError('This doesn’t look like a TradingView "List of trades" export (Trade number / Type / Date and time / Price columns) or a Replay Trading orders export (Side / Fill price / Placing time / Closing time / Status columns).')
          return
        }
        setHeaderMap(hMap)
        setCsvRows(rows.slice(1))
      } catch (e) {
        setError(`Could not read this file: ${e instanceof Error ? e.message : 'unknown error'}.`)
      }
    }
    reader.readAsText(file)
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    processFile(file)
  }

  async function handleImport() {
    if (!parsed || parsed.rows.length === 0) return
    if (!symbol.trim()) { setError('Symbol is required'); return }
    setImporting(true)
    setError('')
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setError('Not authenticated'); setImporting(false); return }

    let importRows = parsed.rows
    let dupCount = 0
    // Duplicates are ALWAYS skipped (a database unique index backs this up) —
    // re-uploading a TradingView export that includes earlier sessions is safe.
    {
      const sortedDates = parsed.rows.map(r => r.date).sort()
      const existingKeys = new Set<string>()
      const PAGE = 1000
      let offset = 0
      for (;;) {
        const { data: existing, error: exErr } = await supabase
          .from('backtest_trades')
          .select('date, time, side, entry_price, exit_price, exit_qty, exit_time')
          .eq('user_id', user.id)
          .eq('symbol', symbol.toUpperCase())
          .is('deleted_at', null) // a trade you just deleted shouldn't block re-importing it
          .gte('date', sortedDates[0])
          .lte('date', sortedDates[sortedDates.length - 1])
          // Stable total order — without it pages can overlap or skip rows.
          .order('id')
          .range(offset, offset + PAGE - 1)
        if (exErr) { setError(`Could not check for duplicates: ${exErr.message}`); setImporting(false); return }
        const rows = existing ?? []
        for (const r of rows) for (const k of backtestDupKeys(r)) existingKeys.add(k)
        if (rows.length < PAGE) break
        offset += PAGE
      }
      const seenInFile = new Set<string>()
      importRows = parsed.rows.filter(r => {
        const keys = backtestDupKeys(r)
        // Within one file only the exact match counts: two entries at the same price can
        // genuinely close together.
        if (seenInFile.has(keys[0]) || keys.some(k => existingKeys.has(k))) return false
        seenInFile.add(keys[0])
        return true
      })
      dupCount = parsed.rows.length - importRows.length
      if (importRows.length === 0) {
        setImporting(false)
        setDone({ count: 0, dupes: dupCount })
        return
      }
    }

    const payloads = importRows.map(row => {
      const { gross, fees, net } = computePnl(row, pv, fpc)
      return {
        user_id: user.id,
        date: row.date,
        time: row.time,
        symbol: symbol.toUpperCase(),
        asset_type: 'futures',
        side: row.side,
        entry_price: row.entry_price,
        entry_qty: row.entry_qty,
        exit_price: row.exit_price,
        exit_qty: row.exit_qty,
        fees,
        point_value: pv,
        gross_pnl: gross,
        net_pnl: net,
        stop_loss: row.stop_loss,
        take_profit: row.take_profit,
        mae_price: row.mae_price,
        mfe_price: row.mfe_price,
        exit_time: row.exit_time,
        session: row.session,
        notes: row.notes,
        backtested_on: backtestedOn || undefined,
      }
    })

    const insertedIds: string[] = []
    for (let i = 0; i < payloads.length; i += 100) {
      const chunk = payloads.slice(i, i + 100)
      let { data: ins, error: err } = await supabase.from('backtest_trades').insert(chunk).select('id')
      // A duplicate slipped past the pre-check (double-click, a second tab): insert
      // this chunk row by row and skip whatever the unique index rejects.
      if (err?.code === '23505') {
        const ok: { id: string }[] = []
        err = null
        for (const row of chunk) {
          const r = await supabase.from('backtest_trades').insert(row).select('id').single()
          if (r.error?.code === '23505') { dupCount++; continue }
          if (r.error) { err = r.error; break }
          ok.push(r.data)
        }
        ins = ok
      }
      if (err) {
        let rollbackNote = ''
        if (insertedIds.length > 0) {
          let rollbackFailed = false
          for (let j = 0; j < insertedIds.length; j += 100) {
            const { error: delErr } = await supabase.from('backtest_trades').delete().in('id', insertedIds.slice(j, j + 100))
            if (delErr) { rollbackFailed = true; break }
          }
          rollbackNote = rollbackFailed
            ? ` WARNING: ${insertedIds.length} rows were already imported and could not be removed — do NOT re-import the full file.`
            : ` The ${insertedIds.length} rows imported before the error were removed — fix the file and re-import it whole.`
        }
        setError(`Import failed: ${err.message}.${rollbackNote}`)
        setImporting(false)
        return
      }
      insertedIds.push(...(ins ?? []).map(r => r.id))
    }

    setImporting(false)
    setDone({ count: insertedIds.length, dupes: dupCount })
    router.refresh()
  }

  const fmt = (n: number) => `${n >= 0 ? '+' : '-'}$${Math.abs(n).toFixed(2)}`
  const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
  const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }

  const titleId = useId()
  // Escape closes from anywhere, like the X — but never mid-import: unmounting would
  // drop the in-flight insert's result (success count or error) on the floor.
  const safeClose = () => { if (!importing) onClose() }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !importing) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [importing, onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.7)' }} onClick={safeClose}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative flex flex-col w-full max-w-2xl max-h-[85vh] rounded-xl overflow-hidden" style={cardStyle} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
          <h2 id={titleId} className="font-semibold text-lg flex items-center gap-2"><Upload size={18} /> Import Backtest Trades</h2>
          <button onClick={safeClose} aria-label="Close" className="p-1 rounded hover:opacity-70"><X size={18} /></button>
        </div>

        <div className="overflow-y-auto flex-1 px-6 py-5 space-y-4">
          {done ? (
            <div className="flex flex-col items-center py-8 text-center">
              <CheckCircle2 size={48} style={{ color: done.count > 0 ? 'var(--green)' : 'var(--yellow)' }} />
              <h3 className="text-lg font-semibold mt-4">Imported {done.count} backtest trades</h3>
              <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
                {done.dupes > 0
                  ? `${done.dupes} row${done.dupes > 1 ? 's' : ''} skipped — already in your backtest log (same date, time, side, prices & qty).`
                  : 'Your backtest log has been updated.'}
              </p>
              <div className="flex gap-3 mt-6">
                {onViewImported && (
                  <button onClick={() => { onViewImported(backtestedOn); onClose() }} className="px-6 py-2 rounded-lg text-sm font-semibold" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                    View {backtestedOn} session
                  </button>
                )}
                <button onClick={onClose} className="px-6 py-2 rounded-lg text-sm font-semibold" style={{ background: 'var(--blue)', color: '#000' }}>
                  Done
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                  Upload a TradingView CSV export: &quot;List of trades&quot;, or a Replay Trading orders file (replay-trading-orders-….csv).
                  These import as backtest trades — kept fully separate from your live prop-eval log.
                </p>
                <div
                  className="flex flex-col items-center justify-center py-8 rounded-xl cursor-pointer transition-opacity hover:opacity-80"
                  style={{ background: 'var(--bg)', border: '2px dashed var(--border)' }}
                  onClick={() => fileRef.current?.click()}
                  onDragOver={e => e.preventDefault()}
                  onDrop={e => { e.preventDefault(); const file = e.dataTransfer.files?.[0]; if (file) processFile(file) }}
                >
                  <Upload size={24} style={{ color: 'var(--text-muted)' }} />
                  <p className="text-sm mt-2 font-semibold">Click to select CSV file</p>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>or drag and drop</p>
                </div>
                <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={handleFile} />
              </div>

              {csvRows && (
                <>
                  {/* "List of trades" has no symbol column — must be set explicitly */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{orderHeaders ? 'Symbol' : 'Symbol (not in the export — set it here)'}</label>
                      <input value={symbol} onChange={e => {
                        const v = e.target.value
                        setSymbol(v)
                        const preset = FUTURES_POINT_VALUES[v.toUpperCase()]
                        if (preset) setPointValue(String(preset))
                      }} placeholder="e.g. MNQ" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Point Value ($)</label>
                      <input type="number" step="0.01" value={pointValue} onChange={e => setPointValue(e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Backtested on (your replay session)</label>
                    <input type="date" value={backtestedOn} onChange={e => setBacktestedOn(e.target.value)} className="w-44 px-3 py-2 text-sm mb-3 block" style={inputStyle} />
                    <label className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Commission per contract, round trip ($)</label>
                    <input type="number" step="0.01" min="0" value={feePerContract} onChange={e => setFeePerContract(e.target.value)} className="w-40 px-3 py-2 text-sm" style={inputStyle} />
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Bar Replay exports show $0 commission. Apex on Tradovate charges $1.04 per contract round trip — applied so backtests match live costs. Ignored for trades where the export has its own commission.
                    </p>
                  </div>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Assumes trade times in the export are America/New_York (this app&apos;s Replay timezone) — check the times below if your TradingView chart used a different timezone.
                  </p>
                  {orderHeaders && (
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Orders file: filled orders are paired into trades. It has no MAE/MFE, so those stay blank — the &quot;List of trades&quot; export includes them.
                    </p>
                  )}
                </>
              )}

              {parsed && (
                <>
                  {parsed.errors.length > 0 && (
                    <div className="rounded-lg p-3 space-y-1" style={{ background: 'color-mix(in srgb, var(--red) 10%, transparent)', border: '1px solid var(--red)' }}>
                      <p className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--red)' }}>
                        <AlertTriangle size={14} /> {parsed.errors.length} problem{parsed.errors.length > 1 ? 's' : ''} — not imported
                      </p>
                      <div className="text-xs space-y-0.5 max-h-24 overflow-y-auto" style={{ color: 'var(--text-muted)' }}>
                        {parsed.errors.slice(0, 10).map((e, i) => <p key={i}>{e}</p>)}
                        {parsed.errors.length > 10 && <p>…and {parsed.errors.length - 10} more</p>}
                      </div>
                    </div>
                  )}

                  {parsed.warnings.length > 0 && (
                    <div className="rounded-lg p-3 space-y-1" style={{ background: 'color-mix(in srgb, var(--yellow) 10%, transparent)', border: '1px solid var(--yellow)' }}>
                      <p className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--yellow)' }}>
                        <AlertTriangle size={14} /> Worth checking
                      </p>
                      <div className="text-xs space-y-0.5 max-h-24 overflow-y-auto" style={{ color: 'var(--text-muted)' }}>
                        {parsed.warnings.slice(0, 10).map((w, i) => <p key={i}>{w}</p>)}
                        {parsed.warnings.length > 10 && <p>…and {parsed.warnings.length - 10} more</p>}
                      </div>
                    </div>
                  )}

                  {(() => {
                    // Cross-check our recomputed P&L against the CSV's own stated value —
                    // a material mismatch almost always means the point value is wrong.
                    const mismatches = parsed.rows.filter(r => {
                      if (r.statedNetPnl == null) return false
                      // The CSV's net only includes TradingView's own commission, so compare like for like.
                      const { gross } = computePnl(r, pv, 0)
                      return Math.abs(gross - r.fileCommission - r.statedNetPnl) > Math.max(1, Math.abs(r.statedNetPnl) * 0.05)
                    })
                    if (mismatches.length === 0) return null
                    return (
                      <div className="rounded-lg p-3 space-y-1" style={{ background: 'color-mix(in srgb, var(--yellow) 10%, transparent)', border: '1px solid var(--yellow)' }}>
                        <p className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--yellow)' }}>
                          <AlertTriangle size={14} /> {mismatches.length} trade{mismatches.length > 1 ? 's' : ''} don&apos;t match the CSV&apos;s stated P&amp;L
                        </p>
                        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                          Trade {mismatches[0].tradeNumber}: CSV says {fmt(mismatches[0].statedNetPnl!)}, computed {fmt(computePnl(mismatches[0], pv, 0).gross - mismatches[0].fileCommission)} at ${pv}/point — double-check the point value above.
                        </p>
                      </div>
                    )
                  })()}

                  {parsed.rows.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-sm font-semibold">{parsed.rows.length} backtest trades ready to import</p>
                      <div className="rounded-lg overflow-x-auto" style={{ border: '1px solid var(--border)' }}>
                        <table className="w-full text-xs min-w-[600px]">
                          <thead>
                            <tr style={{ borderBottom: '1px solid var(--border)' }}>
                              {['Date', 'Time', 'Side', 'Entry', 'Exit', 'Qty', 'Net P&L'].map(h => (
                                <th key={h} className="px-3 py-2 text-left" style={{ color: 'var(--text-muted)' }}>{h}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {parsed.rows.slice(0, 20).map((r, i) => {
                              const { net } = computePnl(r, pv, fpc)
                              return (
                                <tr key={i} style={{ borderBottom: '1px solid var(--border)' }}>
                                  <td className="px-3 py-2">{r.date}</td>
                                  <td className="px-3 py-2 tabular-nums">{r.time}{r.exit_time ? `→${r.exit_time}` : ''}</td>
                                  <td className="px-3 py-2 uppercase" style={{ color: r.side === 'long' ? 'var(--green)' : 'var(--red)' }}>{r.side}</td>
                                  <td className="px-3 py-2">${r.entry_price}</td>
                                  <td className="px-3 py-2">${r.exit_price}</td>
                                  <td className="px-3 py-2">{r.exit_qty}</td>
                                  <td className="px-3 py-2 font-semibold" style={{ color: net >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmt(net)}</td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                        {parsed.rows.length > 20 && (
                          <p className="text-xs text-center py-2" style={{ color: 'var(--text-muted)' }}>
                            …and {parsed.rows.length - 20} more rows
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}

              {error && <p className="text-sm" style={{ color: 'var(--red)' }}>{error}</p>}
            </>
          )}
        </div>

        {!done && (
          <div className="flex items-center gap-3 px-6 py-4 shrink-0" style={{ borderTop: '1px solid var(--border)' }}>
            <p className="text-xs mr-auto" style={{ color: 'var(--text-muted)' }}>
                Trades already in your backtest log are skipped automatically.
              </p>
            <button onClick={safeClose} className="px-5 py-2 rounded-lg text-sm" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>Cancel</button>
            <button onClick={handleImport} disabled={importing || !parsed || parsed.rows.length === 0}
              className="px-5 py-2 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--blue)', color: '#000' }}>
              {importing ? 'Importing...' : `Import ${parsed?.rows.length ?? 0} Trades`}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
