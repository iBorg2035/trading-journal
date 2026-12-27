'use client'

import { useState, useRef, useEffect, useId } from 'react'
import { X, Upload, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { FUTURES_POINT_VALUES } from '@/lib/risk'
import { parseCSV } from '@/lib/csv'
import { zonedToET, futuresRoot, isSyncFuturesExport } from '@/lib/importFormat'
import { parseRating, RATING_MIGRATION } from '@/lib/rating'

interface ParsedRow {
  line: number // original CSV line number, for actionable error messages
  date: string
  time: string | null
  symbol: string
  asset_type: string
  side: string
  entry_price: number
  exit_price: number
  entry_qty: number
  exit_qty: number
  fees: number
  point_value: number
  stop_loss: number | null
  take_profit: number | null
  exit_time: string | null
  session: string | null
  setup_tags: string | null
  strategy: string | null
  emotion: string | null
  exit_reason: string | null
  playbook: string | null
  notes: string | null
  mae_price: number | null
  mfe_price: number | null
  rating: number | null
}

interface ParseResult {
  rows: ParsedRow[]
  warnings: string[]
  errors: string[]
}

const VALID_ASSET_TYPES = ['options', 'futures', 'stocks', 'crypto', 'bets']
const VALID_SIDES = ['long', 'short']
// Anything else (blank, or an old-style value) is left empty and the database sets it
// from the entry time (public.session_for).
const VALID_SESSIONS = ['asia', 'london', 'ny_pre', 'ny_am', 'ny_lunch', 'ny_pm']
const VALID_EMOTIONS = ['great', 'good', 'neutral', 'bad', 'terrible']

export function normalize(headers: string[]): Map<string, number> {
  const map = new Map<string, number>()
  const aliases: Record<string, string[]> = {
    date: ['date', 'trade_date', 'tradedate', 'trading_date'],
    time: ['time', 'entry_time', 'entrytime'],
    symbol: ['symbol', 'ticker', 'instrument'],
    // NOTE: no bare 'type' alias — broker exports commonly use "Type" for Buy/Sell,
    // which would silently land in asset_type and leave side to a wrong inference.
    asset_type: ['asset_type', 'assettype', 'asset'],
    side: ['side', 'direction', 'type', 'buy_sell', 'buy/sell', 'b/s', 'action'],
    entry_price: ['entry_price', 'entryprice', 'entry', 'open_price', 'openprice'],
    exit_price: ['exit_price', 'exitprice', 'exit', 'close_price', 'closeprice'],
    entry_qty: ['entry_qty', 'entryqty', 'qty', 'quantity', 'contracts', 'size'],
    exit_qty: ['exit_qty', 'exitqty'],
    // Fees and commission are separate columns in some exports (SyncFutures: an
    // empty "Fees" next to a filled "Commission") — both are read and added up. When
    // both have values the preview warns: some brokers' Fees is already the total.
    fees: ['fees', 'fee'],
    commission: ['commission', 'commissions'],
    point_value: ['point_value', 'pointvalue', 'multiplier'],
    stop_loss: ['stop_loss', 'stoploss', 'stop', 'sl'],
    take_profit: ['take_profit', 'takeprofit', 'target', 'tp'],
    exit_time: ['exit_time', 'exittime', 'close_time'],
    session: ['session'],
    setup_tags: ['setup_tags', 'setuptags', 'tags', 'setup'],
    strategy: ['strategy'],
    emotion: ['emotion', 'mood'],
    exit_reason: ['exit_reason', 'exitreason', 'reason'],
    playbook: ['playbook'],
    rating: ['rating', 'trade_rating', 'stars'],
    notes: ['notes', 'note', 'comment', 'comments'],
    net_pnl: ['net_pnl', 'netpnl', 'pnl', 'net_p&l', 'net p&l', 'profit', 'net'],
    gross_pnl: ['gross_pnl', 'grosspnl', 'gross_p&l', 'gross p&l', 'gross'],
    mae_price: ['mae_price', 'maeprice', 'mae'],
    mfe_price: ['mfe_price', 'mfeprice', 'mfe'],
  }
  // Match by ALIAS priority, not header position: 'side' must beat 'type' even when
  // the type column appears first in the file.
  const normalized = headers.map(h => h.toLowerCase().replace(/[\s-]/g, '_'))
  for (const [field, names] of Object.entries(aliases)) {
    for (const name of names) {
      const idx = normalized.indexOf(name)
      if (idx !== -1) { map.set(field, idx); break }
    }
  }
  return map
}

// NinjaTrader's "Performance" export (and similar platforms) is a fundamentally
// different shape from everything else this importer handles: one row IS already a
// closed round-trip trade, with separate buy/sell prices and timestamps instead of a
// single side + entry/exit pair — and there's no side column at all. Side is implied
// by which leg happened first: bought-then-sold is long, sold-then-bought is short
// (opened short, bought back to cover). Detected and transformed into the same
// canonical row shape everything else produces, then handed to the normal parseRows —
// no changes needed to the core parsing/validation logic below.
const NT_ALIASES: Record<string, string[]> = {
  symbol: ['symbol'],
  qty: ['qty', 'quantity'],
  buy_price: ['buyprice'],
  sell_price: ['sellprice'],
  pnl: ['pnl'],
  bought_timestamp: ['boughttimestamp'],
  sold_timestamp: ['soldtimestamp'],
}
const NT_REQUIRED = ['symbol', 'qty', 'buy_price', 'sell_price', 'bought_timestamp', 'sold_timestamp']

function detectNinjaTraderHeaders(headers: string[]): Map<string, number> | null {
  const normalized = headers.map(h => h.toLowerCase().replace(/[\s_-]/g, ''))
  const map = new Map<string, number>()
  for (const [field, names] of Object.entries(NT_ALIASES)) {
    for (const name of names) {
      const idx = normalized.indexOf(name)
      if (idx !== -1) { map.set(field, idx); break }
    }
  }
  return NT_REQUIRED.every(f => map.has(f)) ? map : null
}

// "MM/DD/YYYY HH:MM:SS" -> { date: "YYYY-MM-DD", time: "HH:MM:SS" }. Lexicographic
// comparison of the combined "date time" string then correctly orders two fills
// (needed to tell which leg opened the trade) without a full Date object.
function parseNinjaTimestamp(raw: string): { date: string; time: string } | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})$/.exec(raw.trim())
  if (!m) return null
  const [, mo, da, yr, h, mi, s] = m
  return { date: `${yr}-${mo.padStart(2, '0')}-${da.padStart(2, '0')}`, time: `${h.padStart(2, '0')}:${mi}:${s}` }
}

// NinjaTrader's own pnl column is GROSS (matches the export's "Gross P/L" summary
// exactly) — mapped to gross_pnl, not net_pnl. Net has its own stated-vs-computed
// cross-check further down that exists to catch real side/multiplier bugs; feeding
// it a gross figure once a per-contract commission is applied would trip that check
// on a difference that isn't a bug at all, just the commission being subtracted.
const NT_CANONICAL_HEADERS = ['date', 'time', 'symbol', 'side', 'entry_price', 'exit_price', 'entry_qty', 'exit_qty', 'exit_time', 'gross_pnl', 'fees']

function transformNinjaTraderRows(csvRows: string[][], headerMap: Map<string, number>, commissionPerContract: number): string[][] {
  const get = (row: string[], field: string): string => {
    const idx = headerMap.get(field)
    return idx !== undefined && idx < row.length ? row[idx] : ''
  }
  return csvRows.map(row => {
    const symbol = get(row, 'symbol')
    const bought = parseNinjaTimestamp(get(row, 'bought_timestamp'))
    const sold = parseNinjaTimestamp(get(row, 'sold_timestamp'))
    // An empty/short row lets the normal "missing date"/"missing symbol" validation
    // report it with the correct line number, instead of a special case here.
    if (!symbol || !bought || !sold) return []
    const isLong = `${bought.date} ${bought.time}` <= `${sold.date} ${sold.time}`
    const entry = isLong ? bought : sold
    const exit = isLong ? sold : bought
    const entryPrice = isLong ? get(row, 'buy_price') : get(row, 'sell_price')
    const exitPrice = isLong ? get(row, 'sell_price') : get(row, 'buy_price')
    const qty = get(row, 'qty')
    const qtyNum = parseFloat(qty) || 1
    const fees = (qtyNum * commissionPerContract).toFixed(2)
    return [entry.date, entry.time, symbol, isLong ? 'long' : 'short', entryPrice, exitPrice, qty, qty, exit.time, get(row, 'pnl'), fees]
  })
}

export function parseRows(csvRows: string[][], headerMap: Map<string, number>): ParseResult {
  const rows: ParsedRow[] = []
  const warnings: string[] = []
  const bothFeeRows: number[] = [] // rows with Fees AND Commission — one warning for the file
  const errors: string[] = []

  const get = (row: string[], field: string): string => {
    const idx = headerMap.get(field)
    return idx !== undefined && idx < row.length ? row[idx] : ''
  }
  // Broker/Excel numbers arrive as "4,512.25", "$4.52", "(4.50)" — parseFloat alone
  // truncates at the comma (4,512.25 → 4) or NaNs out. Sanitize, then require the
  // WHOLE string to be numeric so partial parses can never slip through.
  const num = (v: string): number | null => {
    if (v === '') return null
    let s = v.replace(/[$,\s]/g, '')
    const paren = /^\((.*)\)$/.exec(s)
    if (paren) s = `-${paren[1]}`
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null
    const n = parseFloat(s)
    return Number.isFinite(n) ? n : null
  }
  // The ISO regex alone accepts 2026-02-30; round-trip through Date to reject
  // impossible dates BEFORE they blow up an entire insert batch at import time.
  const isRealDate = (d: string): boolean => {
    const [y, m, day] = d.split('-').map(Number)
    const dt = new Date(Date.UTC(y, m - 1, day))
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === day
  }
  // Nearly every US broker export (Tradovate, NinjaTrader, Schwab) uses MM/DD/YYYY,
  // often as a combined "06/24/2026 09:30:00" DateTime cell. Normalize to ISO and
  // carve out the time portion instead of hard-rejecting those files.
  const normalizeDate = (raw: string): { iso: string | null; timePart: string | null } => {
    let s = raw.trim()
    let timePart: string | null = null
    // Split on a space OR a literal 'T' — standard ISO-8601 datetimes
    // ("2026-06-24T09:30:00", the form many APIs/exports emit) use 'T', not a space.
    const spaceIdx = /[ T]/.exec(s)?.index ?? -1
    if (spaceIdx > 0) {
      const rest = s.slice(spaceIdx + 1).trim()
      const tm = /^(\d{1,2}):(\d{2})(:\d{2})?\s*(AM|PM)?$/i.exec(rest)
      if (tm) {
        let h = parseInt(tm[1], 10)
        const ampm = tm[4]?.toUpperCase()
        if (ampm === 'PM' && h < 12) h += 12
        if (ampm === 'AM' && h === 12) h = 0
        timePart = `${String(h).padStart(2, '0')}:${tm[2]}${tm[3] ?? ''}`
      }
      s = s.slice(0, spaceIdx)
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { iso: s, timePart }
    const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s)
    if (us) return { iso: `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`, timePart }
    return { iso: null, timePart }
  }

  // Normalize a STANDALONE time cell the same way the combined-DateTime split does
  // (pad the hour, convert AM/PM). Without this, an unpadded "9:30" or "9:30 AM"
  // (Excel's own time format) reaches Postgres unvalidated — failing the whole
  // 100-row insert chunk on one bad value — and never matches the DB's zero-padded
  // "09:30:00" in the duplicate-detection key, silently disabling re-import dedupe.
  const normalizeTime = (raw: string): string | null => {
    const s = raw.trim()
    if (!s) return null
    const tm = /^(\d{1,2}):(\d{2})(:\d{2})?\s*(AM|PM)?$/i.exec(s)
    if (!tm) return null
    let h = parseInt(tm[1], 10)
    const ampm = tm[4]?.toUpperCase()
    if (ampm === 'PM' && h < 12) h += 12
    if (ampm === 'AM' && h === 12) h = 0
    if (h > 23) return null
    return `${String(h).padStart(2, '0')}:${tm[2]}${tm[3] ?? ''}`
  }

  for (let i = 0; i < csvRows.length; i++) {
    const row = csvRows[i]
    const lineNum = i + 2 // +1 for 0-index, +1 for header row

    const rawDate = get(row, 'date')
    const symbol = get(row, 'symbol')
    if (!rawDate) { errors.push(`Row ${lineNum}: missing date`); continue }
    if (!symbol) { errors.push(`Row ${lineNum}: missing symbol`); continue }
    // Postgres date columns need ISO YYYY-MM-DD. Normalize US formats; a date that
    // still doesn't parse would otherwise reject the entire 100-row insert batch.
    const { iso: date, timePart: dateTimePart } = normalizeDate(rawDate)
    if (!date || !isRealDate(date)) {
      errors.push(`Row ${lineNum}: date "${rawDate}" not recognized (use YYYY-MM-DD or MM/DD/YYYY)`)
      continue
    }

    const entryPrice = num(get(row, 'entry_price'))
    const exitPrice = num(get(row, 'exit_price'))
    if (entryPrice == null) { errors.push(`Row ${lineNum}: missing/invalid entry price`); continue }
    // DB check constraint entry_price > 0 — catch it per row here, otherwise one bad
    // row fails its whole 100-row insert chunk with a raw constraint error.
    if (entryPrice <= 0) { errors.push(`Row ${lineNum}: entry price must be greater than 0`); continue }
    if (exitPrice == null) { errors.push(`Row ${lineNum}: missing/invalid exit price`); continue }

    let assetType = get(row, 'asset_type').toLowerCase()
    if (!assetType) assetType = 'futures'
    if (!VALID_ASSET_TYPES.includes(assetType)) {
      warnings.push(`Row ${lineNum}: unknown asset type "${assetType}", defaulting to futures`)
      assetType = 'futures'
    }

    // Fees before side inference — inference needs them to reconstruct gross P&L.
    // Several platforms export commissions as negatives; costs are positive here.
    const cost = (field: 'fees' | 'commission') => {
      let v = num(get(row, field)) ?? 0
      if (v < 0) {
        v = Math.abs(v)
        warnings.push(`Row ${lineNum}: negative ${field} interpreted as a cost of $${v.toFixed(2)}`)
      }
      return v
    }
    const feeCol = cost('fees')
    const commissionCol = cost('commission')
    if (feeCol > 0 && commissionCol > 0) {
      bothFeeRows.push(lineNum)
    }
    const fees = Math.round((feeCol + commissionCol) * 100) / 100

    let side = get(row, 'side').toLowerCase().trim()
    // Broker order conventions → our long/short.
    if (side === 'buy' || side === 'b' || side === 'bought') side = 'long'
    if (side === 'sell' || side === 's' || side === 'sold') side = 'short'
    if (!side) {
      // Infer from GROSS P&L vs price direction. Net is poisoned by fees: a small
      // winner whose fees exceed the gross gain has negative net and would flip sides.
      const gross = num(get(row, 'gross_pnl'))
      const net = num(get(row, 'net_pnl'))
      const grossEst = gross ?? (net != null ? net + fees : null)
      if (grossEst != null && Math.abs(grossEst) > 0.005 && exitPrice !== entryPrice) {
        side = grossEst >= 0 ? (exitPrice > entryPrice ? 'long' : 'short') : (exitPrice < entryPrice ? 'long' : 'short')
        warnings.push(`Row ${lineNum}: no side, inferred "${side}" from P&L`)
      } else {
        side = 'long'
        warnings.push(`Row ${lineNum}: no side and none inferable, defaulting to long — verify this row`)
      }
    }
    if (!VALID_SIDES.includes(side)) { side = 'long'; warnings.push(`Row ${lineNum}: invalid side "${get(row, 'side')}", defaulting to long`) }

    const entryQty = num(get(row, 'entry_qty')) ?? 1
    const exitQty = num(get(row, 'exit_qty')) ?? entryQty
    // Negative/zero qty would flip or zero the P&L sign — reject rather than store bad data.
    if (entryQty <= 0 || exitQty <= 0) {
      errors.push(`Row ${lineNum}: quantity must be greater than 0`)
      continue
    }
    // P&L is computed off exit_qty; a mismatch (partial fill) silently mis-sizes it.
    if (entryQty !== exitQty) {
      warnings.push(`Row ${lineNum}: entry qty (${entryQty}) ≠ exit qty (${exitQty}); P&L uses exit qty`)
    }
    // Futures P&L is per-point-value; without a multiplier column, fall back to the
    // known contract specs — else an ES trade imports at 1/50th of its real P&L.
    // Broker exports rarely use the bare root: Schwab/TOS write "/ES", and contract-
    // month-coded tickers like "ESU25"/"MESM6" are common — strip both before lookup.
    let pointValue = num(get(row, 'point_value'))
    if (pointValue == null && assetType === 'futures') {
      const root = symbol.toUpperCase().replace(/^\//, '').replace(/[FGHJKMNQUVXZ]\d{1,2}$/, '')
      const preset = FUTURES_POINT_VALUES[symbol.toUpperCase()] ?? FUTURES_POINT_VALUES[root]
      if (preset) {
        pointValue = preset
      } else {
        warnings.push(`Row ${lineNum}: no point_value for futures symbol "${symbol.toUpperCase()}" — using 1, P&L may be understated`)
      }
    }
    pointValue = pointValue ?? 1

    const session = get(row, 'session').toLowerCase()
    const emotion = get(row, 'emotion').toLowerCase()

    // A full timestamp with its own zone (SyncFutures: "2026-11-18T12:40:01+00:00",
    // UTC) is converted to ET — and its ET date replaces the date column, which in
    // such exports is the SESSION date (an 18:30 ET Sunday fill is "Monday"), while
    // the journal stores the calendar date + time and derives the session itself.
    const rawTime = get(row, 'time')
    const zonedEntry = rawTime ? zonedToET(rawTime) : null
    const normalizedTime = zonedEntry ? zonedEntry.time : rawTime ? normalizeTime(rawTime) : null
    if (rawTime && normalizedTime == null) {
      warnings.push(`Row ${lineNum}: entry time "${rawTime}" not recognized — left blank`)
    }
    const rawExitTime = get(row, 'exit_time')
    const zonedExit = rawExitTime ? zonedToET(rawExitTime) : null
    const normalizedExitTime = zonedExit ? zonedExit.time : rawExitTime ? normalizeTime(rawExitTime) : null
    if (rawExitTime && normalizedExitTime == null) {
      warnings.push(`Row ${lineNum}: exit time "${rawExitTime}" not recognized — left blank`)
    }

    const parsedRow: ParsedRow = {
      line: lineNum,
      date: zonedEntry?.date ?? date,
      // A combined DateTime cell supplies the entry time when no time column exists.
      time: normalizedTime || dateTimePart || null,
      // Contract months stripped for known futures ("MNQZ6" → "MNQ"), matching how
      // the journal names them everywhere else — and its duplicate check.
      symbol: assetType === 'futures' ? futuresRoot(symbol) : symbol.toUpperCase(),
      asset_type: assetType,
      side,
      entry_price: entryPrice,
      exit_price: exitPrice,
      entry_qty: entryQty,
      exit_qty: exitQty,
      fees,
      point_value: pointValue,
      stop_loss: num(get(row, 'stop_loss')),
      take_profit: num(get(row, 'take_profit')),
      exit_time: normalizedExitTime,
      session: VALID_SESSIONS.includes(session) ? session : null,
      setup_tags: get(row, 'setup_tags') || null,
      strategy: get(row, 'strategy') || null,
      emotion: VALID_EMOTIONS.includes(emotion) ? emotion : null,
      exit_reason: get(row, 'exit_reason') || null,
      playbook: get(row, 'playbook') || null,
      notes: get(row, 'notes') || null,
      mae_price: num(get(row, 'mae_price')),
      mfe_price: num(get(row, 'mfe_price')),
      rating: parseRating(get(row, 'rating')),
    }
    const rawRating = get(row, 'rating')
    if (rawRating && parsedRow.rating == null) warnings.push(`Row ${lineNum}: rating "${rawRating}" isn't 1–5 — left blank`)

    // MAE/MFE are PRICES reached, not points/dollars — a points value (e.g. "20" on a
    // 24,600 entry) computes a five-figure fake excursion. Futures never move 25% in a
    // session, so drop implausible values with a warning rather than poisoning the
    // execution stats. (Wrong-side values are fine — the analytics clamp them to $0.)
    if (parsedRow.mae_price != null && assetType === 'futures' && entryPrice > 0
        && Math.abs(entryPrice - parsedRow.mae_price) / entryPrice > 0.25) {
      warnings.push(`Row ${lineNum}: mae_price ${parsedRow.mae_price} looks like points, not a price — dropped (enter the worst PRICE reached)`)
      parsedRow.mae_price = null
    }
    if (parsedRow.mfe_price != null && assetType === 'futures' && entryPrice > 0
        && Math.abs(parsedRow.mfe_price - entryPrice) / entryPrice > 0.25) {
      warnings.push(`Row ${lineNum}: mfe_price ${parsedRow.mfe_price} looks like points, not a price — dropped (enter the best PRICE reached)`)
      parsedRow.mfe_price = null
    }

    // If the CSV states its own net P&L, cross-check the recomputed value — a material
    // mismatch usually means a wrong side or missing multiplier, never silently ignore it.
    const statedNet = num(get(row, 'net_pnl'))
    if (statedNet != null) {
      const { net } = computePnl(parsedRow)
      if (Math.abs(net - statedNet) > Math.max(1, Math.abs(statedNet) * 0.05)) {
        warnings.push(`Row ${lineNum}: CSV says net ${statedNet.toFixed(2)} but computed ${net.toFixed(2)} — check side/point_value`)
      }
    }

    rows.push(parsedRow)
  }

  if (bothFeeRows.length) {
    // First, so it isn't buried — and once, so it doesn't push row warnings out of view.
    warnings.unshift(`${bothFeeRows.length === 1 ? `Row ${bothFeeRows[0]} has` : `${bothFeeRows.length} rows have`} both Fees and Commission — they were added together. If your broker's Fees already includes commission, delete the Commission column and import again.`)
  }
  return { rows, warnings, errors }
}

function computePnl(row: ParsedRow): { gross: number; net: number } {
  const pv = row.point_value || 1
  const gross = row.side === 'long'
    ? (row.exit_price - row.entry_price) * row.exit_qty * pv
    : (row.entry_price - row.exit_price) * row.exit_qty * pv
  return { gross: Math.round(gross * 100) / 100, net: Math.round((gross - row.fees) * 100) / 100 }
}

export default function ImportModal({ onClose }: { onClose: () => void }) {
  const supabase = createClient()
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)
  const [rawHeaders, setRawHeaders] = useState<string[] | null>(null)
  const [rawDataRows, setRawDataRows] = useState<string[][] | null>(null)
  const [commissionPerContract, setCommissionPerContract] = useState('1')
  const [importing, setImporting] = useState(false)
  const [done, setDone] = useState<{ count: number; dupes: number } | null>(null)
  const [error, setError] = useState('')
  const [skipDuplicates, setSkipDuplicates] = useState(true)
  // Every imported row goes to ONE account — a broker export is per account. Required
  // when there are several, so an import can't land in the wrong account's risk math.
  const [accounts, setAccounts] = useState<{ id: string; name: string; broker_account: string | null; kind: string }[]>([])
  const [accountId, setAccountId] = useState('')
  useEffect(() => {
    let active = true
    supabase.from('accounts').select('id, name, broker_account, kind').eq('status', 'active').order('sort_order').then(({ data }) => {
      if (!active || !data) return
      setAccounts(data)
      if (data.length === 1) setAccountId(data[0].id)
    })
    return () => { active = false }
  }, [supabase])

  // Derived from state during render (not stashed behind an effect) so that editing
  // the commission field re-runs the NinjaTrader transform + parse live, without
  // re-uploading the file. An uncaught exception here would hit the route error
  // boundary and replace the whole page (losing the upload), so contain it.
  let hMap: Map<string, number> | null = null
  let dataRows: string[][] | null = null
  let isNinjaTrader = false
  let formatError: string | null = null
  // A TradingView Strategy Tester / Bar Replay "List of trades" export (Trade number +
  // Type + Date and time) is backtest data. Refuse it here with a pointer, rather than
  // a wall of row errors — and so replay trades can never land in a live account.
  const isTradingViewBacktest = !!rawHeaders && (() => {
    const h = rawHeaders.map(x => x.toLowerCase().trim())
    return h.some(x => x === 'trade number' || x === 'trade #') && h.includes('type') && h.some(x => x.startsWith('date and time') || x === 'date/time')
  })()
  if (rawHeaders && rawDataRows && isTradingViewBacktest) {
    formatError = 'This is a TradingView backtest / Bar Replay export ("List of trades"). Live trades only here — import it on the Backtest page (Backtest → Import Backtest).'
  } else if (rawHeaders && rawDataRows) {
    hMap = normalize(rawHeaders)
    dataRows = rawDataRows
    if (!hMap.has('date') || !hMap.has('symbol')) {
      const ntMap = detectNinjaTraderHeaders(rawHeaders)
      if (ntMap) {
        isNinjaTrader = true
        const commission = parseFloat(commissionPerContract) || 0
        dataRows = transformNinjaTraderRows(rawDataRows, ntMap, commission)
        hMap = normalize(NT_CANONICAL_HEADERS)
      } else {
        formatError = 'CSV must have at least "date" and "symbol" columns'
        hMap = null
        dataRows = null
      }
    }
  }
  let parsed: ParseResult | null = null
  if (hMap && dataRows) {
    try {
      parsed = parseRows(dataRows, hMap)
    } catch (e) {
      parsed = { rows: [], warnings: [], errors: [`Could not parse this file: ${e instanceof Error ? e.message : 'unknown error'}. Please share this file so the importer can be fixed.`] }
    }
  }

  function processFile(file: File) {
    setError('')
    setRawHeaders(null)
    setRawDataRows(null)
    const reader = new FileReader()
    reader.onerror = () => setError('Could not read the file — try again, or check it isn’t corrupted.')
    reader.onload = () => {
      const text = reader.result as string
      const csvRows = parseCSV(text)
      if (csvRows.length < 2) { setError('CSV must have a header row and at least one data row'); return }
      setRawHeaders(csvRows[0])
      setRawDataRows(csvRows.slice(1))
    }
    reader.readAsText(file)
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    // Reset so re-selecting the SAME (fixed) file fires onChange again — otherwise the
    // stale parse stays on screen and the user's corrections appear ignored.
    e.target.value = ''
    if (!file) return
    processFile(file)
  }

  async function handleImport() {
    if (!parsed || parsed.rows.length === 0) return
    if (accounts.length > 0 && !accountId) { setError('Choose which account these trades are from'); return }
    setImporting(true)
    setError('')
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setError('Not authenticated'); setImporting(false); return }

    // Duplicate guard — traders re-export overlapping date ranges from their broker
    // all the time; without this, a re-import silently doubles trades and corrupts
    // every stat. A row is a duplicate when an existing trade matches on
    // date + entry time + side + symbol + prices + quantity. `side` guards against
    // two same-minute, same-price scalps on opposite sides collapsing to one key.
    const dupKey = (t: { date: string; time: string | null; symbol: string; side: string; entry_price: number; exit_price: number; exit_qty: number }) =>
      // futuresRoot on both sides: imports store the root (MNQ), older rows may hold
      // the contract month (MNQZ5) — same trade either way.
      `${t.date}|${(t.time ?? '').slice(0, 5)}|${futuresRoot(t.symbol)}|${t.side}|${Number(t.entry_price)}|${Number(t.exit_price)}|${Number(t.exit_qty)}`
    let importRows = parsed.rows
    let dupCount = 0
    if (skipDuplicates) {
      const sortedDates = parsed.rows.map(r => r.date).sort()
      // Page through — an unlimited select silently truncates at Supabase's
      // server-side row cap, which would leave large accounts' dup keys incomplete
      // and let already-imported rows re-import as "new".
      const existingKeys = new Set<string>()
      const PAGE = 1000
      let offset = 0
      for (;;) {
        const { data: existing, error: exErr } = await supabase
          .from('trades')
          .select('date, time, symbol, side, entry_price, exit_price, exit_qty')
          .eq('user_id', user.id)
          // Per account: copy-traded fills legitimately appear in two accounts.
          .match(accountId ? { account_id: accountId } : {})
          .gte('date', sortedDates[0])
          .lte('date', sortedDates[sortedDates.length - 1])
          // Stable total order — without it pages can overlap or skip rows.
          .order('id')
          .range(offset, offset + PAGE - 1)
        if (exErr) { setError(`Could not check for duplicates: ${exErr.message}`); setImporting(false); return }
        const rows = existing ?? []
        for (const r of rows) existingKeys.add(dupKey(r))
        if (rows.length < PAGE) break
        offset += PAGE
      }
      // Also dedupe WITHIN the file — two overlapping broker exports pasted into one
      // CSV (the exact scenario this guard targets) would otherwise both pass the
      // DB-only check and import twice.
      importRows = parsed.rows.filter(r => {
        const k = dupKey(r)
        if (existingKeys.has(k)) return false
        existingKeys.add(k)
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
      const { gross, net } = computePnl(row)
      // Strip the CSV line number — it's for error reporting, not a trades column.
      // Rating goes in only when the file has one: the column comes from a migration,
      // and sending rating: null for every row would fail imports until it's run.
      const { line: _line, rating, ...cols } = row
      void _line
      return {
        user_id: user.id,
        account_id: accountId || null,
        ...cols,
        ...(rating != null ? { rating } : {}),
        gross_pnl: gross,
        net_pnl: net,
      }
    })

    // Batch insert in chunks of 100, collecting inserted ids so a mid-import failure
    // can be rolled back — otherwise a retry after fixing the file duplicates every
    // row that made it in before the error.
    const insertedIds: string[] = []
    for (let i = 0; i < payloads.length; i += 100) {
      const chunk = payloads.slice(i, i + 100)
      const { data: ins, error: err } = await supabase.from('trades').insert(chunk).select('id')
      if (err) {
        const fromLine = importRows[i]?.line
        const toLine = importRows[Math.min(i + 99, importRows.length - 1)]?.line
        let rollbackNote = ''
        if (insertedIds.length > 0) {
          // Delete in chunks — a single .in() with hundreds of UUIDs can exceed
          // supabase-js's URL-encoded query-string length and fail the rollback itself.
          let rollbackFailed = false
          for (let j = 0; j < insertedIds.length; j += 100) {
            const { error: delErr } = await supabase.from('trades').delete().in('id', insertedIds.slice(j, j + 100))
            if (delErr) { rollbackFailed = true; break }
          }
          rollbackNote = rollbackFailed
            ? ` WARNING: ${insertedIds.length} rows were already imported and could not be removed — do NOT re-import the full file.`
            : ` The ${insertedIds.length} rows imported before the error were removed — fix the file and re-import it whole.`
        }
        const ratingCol = /rating/.test(err.message) && /column|schema cache/i.test(err.message)
        setError(ratingCol
          ? `This file has trade ratings, which need a one-time database update: run ${RATING_MIGRATION} in the Supabase SQL Editor, then import again.${rollbackNote}`
          : `Import failed in CSV lines ${fromLine}–${toLine}: ${err.message}.${rollbackNote}`)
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
          <h2 id={titleId} className="font-semibold text-lg flex items-center gap-2"><Upload size={18} /> Import Trades</h2>
          <button onClick={safeClose} aria-label="Close" className="p-1 rounded hover:opacity-70"><X size={18} /></button>
        </div>

        <div className="overflow-y-auto flex-1 px-6 py-5 space-y-4">
          {done ? (
            <div className="flex flex-col items-center py-8 text-center">
              <CheckCircle2 size={48} style={{ color: done.count > 0 ? 'var(--green)' : 'var(--yellow)' }} />
              <h3 className="text-lg font-semibold mt-4">Imported {done.count} trades</h3>
              <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
                {done.dupes > 0
                  ? `${done.dupes} row${done.dupes > 1 ? 's' : ''} skipped — already in your trade log (same date, time, symbol, prices & qty).`
                  : 'Your trade log has been updated.'}
              </p>
              <button onClick={onClose} className="mt-6 px-6 py-2 rounded-lg text-sm font-semibold" style={{ background: 'var(--accent)', color: '#000' }}>
                Done
              </button>
            </div>
          ) : (
            <>
              {/* File upload */}
              <div className="space-y-2">
                <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                  Upload a CSV with your trades. Required columns: <strong>date</strong>, <strong>symbol</strong>, <strong>entry_price</strong>, <strong>exit_price</strong>.
                  Optional: time, side, asset_type, entry_qty, exit_qty, fees, point_value, stop_loss, take_profit, session, setup_tags, strategy, notes, mae_price, mfe_price.
                  Dates may be YYYY-MM-DD or MM/DD/YYYY (a combined date-time cell works too).
                  A NinjaTrader-style &quot;Performance&quot; export (symbol/qty/buyPrice/sellPrice/boughtTimestamp/soldTimestamp) works too — side is inferred from fill order.
                </p>
                <div
                  className="flex flex-col items-center justify-center py-8 rounded-xl cursor-pointer transition-opacity hover:opacity-80"
                  style={{ background: 'var(--bg)', border: '2px dashed var(--border)' }}
                  onClick={() => fileRef.current?.click()}
                  onDragOver={e => e.preventDefault()}
                  onDrop={e => {
                    e.preventDefault()
                    const file = e.dataTransfer.files?.[0]
                    if (file) processFile(file)
                  }}
                >
                  <Upload size={24} style={{ color: 'var(--text-muted)' }} />
                  <p className="text-sm mt-2 font-semibold">Click to select CSV file</p>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>or drag and drop</p>
                </div>
                <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={handleFile} />
              </div>

              {rawHeaders && isSyncFuturesExport(rawHeaders) && (
                <p className="text-xs px-3 py-2 rounded-lg" style={{ background: 'color-mix(in srgb, var(--blue) 10%, transparent)', border: '1px solid var(--blue)', color: 'var(--text)' }}>
                  SyncFutures export detected. It has no account column, so import one account at a time: in SyncFutures pick
                  that account before Export CSV, then choose the same account below. Times are converted from UTC to ET,
                  contract months are dropped (MNQZ6 → MNQ) and trades already in your journal are skipped.
                </p>
              )}

              {isNinjaTrader && (
                <div className="space-y-1">
                  <label className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Commission per contract ($)</label>
                  <input
                    type="number" step="0.01" value={commissionPerContract}
                    onChange={e => setCommissionPerContract(e.target.value)}
                    className="w-full px-3 py-2 text-sm"
                    style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }}
                  />
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    NinjaTrader Performance exports don&apos;t include a fees column — this is applied as (qty × commission) per trade so Net P&amp;L reflects real costs.
                  </p>
                </div>
              )}

              {/* Parse results */}
              {parsed && (
                <>
                  {parsed.errors.length > 0 && (
                    <div className="rounded-lg p-3 space-y-1" style={{ background: 'color-mix(in srgb, var(--red) 10%, transparent)', border: '1px solid var(--red)' }}>
                      <p className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--red)' }}>
                        <AlertTriangle size={14} /> {parsed.errors.length} rows skipped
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
                        <AlertTriangle size={14} /> {parsed.warnings.length} warnings
                      </p>
                      <div className="text-xs space-y-0.5 max-h-24 overflow-y-auto" style={{ color: 'var(--text-muted)' }}>
                        {parsed.warnings.slice(0, 10).map((w, i) => <p key={i}>{w}</p>)}
                        {parsed.warnings.length > 10 && <p>…and {parsed.warnings.length - 10} more</p>}
                      </div>
                    </div>
                  )}

                  {parsed.rows.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-sm font-semibold">{parsed.rows.length} trades ready to import</p>
                      <div className="rounded-lg overflow-x-auto" style={{ border: '1px solid var(--border)' }}>
                        <table className="w-full text-xs min-w-[600px]">
                          <thead>
                            <tr style={{ borderBottom: '1px solid var(--border)' }}>
                              {['Date', 'Symbol', 'Side', 'Entry', 'Exit', 'Qty', 'Fees', 'Net P&L'].map(h => (
                                <th key={h} className="px-3 py-2 text-left" style={{ color: 'var(--text-muted)' }}>{h}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {parsed.rows.slice(0, 20).map((r, i) => {
                              const { net } = computePnl(r)
                              return (
                                <tr key={i} style={{ borderBottom: '1px solid var(--border)' }}>
                                  <td className="px-3 py-2">{r.date}</td>
                                  <td className="px-3 py-2 font-semibold">{r.symbol}</td>
                                  <td className="px-3 py-2 uppercase" style={{ color: r.side === 'long' ? 'var(--green)' : 'var(--red)' }}>{r.side}</td>
                                  <td className="px-3 py-2">${r.entry_price}</td>
                                  <td className="px-3 py-2">${r.exit_price}</td>
                                  <td className="px-3 py-2">{r.exit_qty}</td>
                                  <td className="px-3 py-2">${r.fees}</td>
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

              {(error || formatError) && <p className="text-sm" style={{ color: 'var(--red)' }}>{error || formatError}</p>}
            </>
          )}
        </div>

        {!done && (
          <div className="flex items-center gap-3 px-6 py-4 shrink-0" style={{ borderTop: '1px solid var(--border)' }}>
            {accounts.length > 0 && (
              <select value={accountId} onChange={e => setAccountId(e.target.value)} aria-label="Account"
                className="px-2 py-1.5 text-xs rounded-lg"
                style={{ background: 'var(--bg)', border: `1px solid ${accountId ? 'var(--border)' : 'var(--yellow)'}`, color: 'var(--text)' }}>
                <option value="">Choose account…</option>
                {accounts.map(a => <option key={a.id} value={a.id}>{a.name}{a.broker_account ? ` — ${a.broker_account}` : ''}</option>)}
              </select>
            )}
            <label className="flex items-center gap-2 text-xs cursor-pointer select-none mr-auto" style={{ color: 'var(--text-muted)' }}>
              <input type="checkbox" checked={skipDuplicates} onChange={e => setSkipDuplicates(e.target.checked)} />
              Skip rows already in my trade log
            </label>
            <button onClick={safeClose} className="px-5 py-2 rounded-lg text-sm" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>Cancel</button>
            <button onClick={handleImport} disabled={importing || !parsed || parsed.rows.length === 0}
              className="px-5 py-2 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--accent)', color: '#000' }}>
              {importing ? 'Importing...' : `Import ${parsed?.rows.length ?? 0} Trades`}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
