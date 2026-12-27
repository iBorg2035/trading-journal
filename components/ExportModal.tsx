'use client'

import { useState, useId, useEffect } from 'react'
import { X, Download } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { etCalendarDate } from '@/lib/risk'

type ExportFormat = 'csv' | 'json'

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function monthRange(year: number, month: number): { from: string; to: string } {
  const from = `${year}-${String(month + 1).padStart(2, '0')}-01`
  const lastDay = new Date(year, month + 1, 0).getDate()
  const to = `${year}-${String(month + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
  return { from, to }
}

function toCSV(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return ''
  const headers = Object.keys(rows[0])
  const lines = [headers.join(',')]
  for (const row of rows) {
    lines.push(headers.map(h => {
      const v = row[h]
      if (v == null) return ''
      // jsonb columns (pretrade = array of objects, edges = string array) would
      // String() to "[object Object]" — serialise them as JSON instead.
      let s = typeof v === 'object' ? JSON.stringify(v) : String(v)
      // Formula-injection guard: trade notes are free text a user later opens
      // straight in Excel/Sheets — a note starting with =/+/-/@ would otherwise
      // execute as a formula. Prefix with a literal quote to force text. Strings
      // only: a negative number (-152.5 on every loss) must stay a number, or
      // spreadsheet sums and our own importer break on '-152.5.
      if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = `'${s}`
      return s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r') ? `"${s.replace(/"/g, '""')}"` : s
    }).join(','))
  }
  // BOM + CRLF: Excel opens BOM-less UTF-8 as mojibake (en-dashes/emoji in trade
  // notes garble) and some builds mishandle bare \n. The import parser strips the
  // BOM back out, so round-tripping our own files stays lossless.
  return '\uFEFF' + lines.join('\r\n')
}

// Supabase/PostgREST caps unlimited selects at a server-side row limit (default
// 1000) — a plain .select() on a large account silently truncates. Page through
// with .range() until a short page comes back, so "All Time" actually means all time.
async function fetchAllRows(
  build: (from: number, to: number) => PromiseLike<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>,
): Promise<{ data: Record<string, unknown>[]; error: string | null }> {
  const PAGE = 1000
  const out: Record<string, unknown>[] = []
  let offset = 0
  for (;;) {
    const { data, error } = await build(offset, offset + PAGE - 1)
    if (error) return { data: out, error: error.message }
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < PAGE) break
    offset += PAGE
  }
  return { data: out, error: null }
}

function triggerDownload(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  // Revoke on the next tick — revoking synchronously can cancel the download in
  // some browsers before it starts.
  setTimeout(() => { URL.revokeObjectURL(url); a.remove() }, 0)
}

interface Props {
  onClose: () => void
  // Same modal everywhere, but the sensible starting selection differs by where it
  // was opened from (e.g. the Backtest page wants Backtest checked, not the global
  // Trades+Journal default) — the caller knows that context, this doesn't.
  initialIncludeTrades?: boolean
  initialIncludeJournal?: boolean
  initialIncludeBacktest?: boolean
}

export default function ExportModal({ onClose, initialIncludeTrades = true, initialIncludeJournal = true, initialIncludeBacktest = false }: Props) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth())
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  // Independent toggles, not a single choice — reviewing backtests against live
  // trades (the whole point of having both) means wanting them in the SAME export,
  // not two separate runs.
  const [includeTrades, setIncludeTrades] = useState(initialIncludeTrades)
  const [includeJournal, setIncludeJournal] = useState(initialIncludeJournal)
  const [includeBacktest, setIncludeBacktest] = useState(initialIncludeBacktest)
  const [format, setFormat] = useState<ExportFormat>('csv')
  const [useCustom, setUseCustom] = useState(false)
  // Quick ranges save prop traders exporting month-by-month for taxes / full-eval review.
  const [quickRange, setQuickRange] = useState<'all' | 'ytd' | '3m' | null>(null)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')
  const supabase = createClient()

  function selectMonth(m: number) {
    setMonth(m)
    setUseCustom(false)
    setQuickRange(null)
  }

  function quickRangeDates(q: 'all' | 'ytd' | '3m'): { from: string; to: string; label: string } {
    // ET calendar date, not the browser's local date (the app's dates are ET) and not
    // the trading day: the export matches the raw `date` column, and the 18:00 rollover
    // would turn New Year's Eve evening into Jan 1 — an empty "YTD".
    const today = etCalendarDate()
    if (q === 'all') return { from: '1970-01-01', to: today, label: 'all-time' }
    if (q === 'ytd') return { from: `${today.slice(0, 4)}-01-01`, to: today, label: `ytd-${today.slice(0, 4)}` }
    // Three months back from `today`'s components (UTC math, no local-clock reads).
    // Clamp to the target month's last day: May 31 -> Feb 28, not an overflow into March.
    const [y, m, day] = today.split('-').map(Number)
    const target = new Date(Date.UTC(y, m - 1 - 3, 1))
    const lastDayOfTargetMonth = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
    target.setUTCDate(Math.min(day, lastDayOfTargetMonth))
    const from = target.toISOString().slice(0, 10)
    return { from, to: today, label: 'last-3-months' }
  }

  async function handleExport() {
    setExporting(true)
    setError('')
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setError('Not authenticated'); setExporting(false); return }

    const quick = quickRange ? quickRangeDates(quickRange) : null
    const range = quick ?? (useCustom ? { from: fromDate, to: toDate } : monthRange(year, month))
    if (!range.from || !range.to) { setError('Select a date range'); setExporting(false); return }
    if (range.from > range.to) { setError('"From" date is after "To" date'); setExporting(false); return }
    if (!includeTrades && !includeJournal && !includeBacktest) { setError('Select at least one thing to include'); setExporting(false); return }

    const result: Record<string, unknown> = { exported_at: new Date().toISOString(), from: range.from, to: range.to }
    // (key, resultKey, csvFilePrefix, label-for-the-empty-range error message)
    const parts: { key: string; csvPrefix: string; errLabel: string }[] = []

    if (includeTrades) {
      const { data: trades, error: err } = await fetchAllRows((from, to) =>
        supabase
          .from('trades')
          .select('*')
          .eq('user_id', user.id)
          .gte('date', range.from)
          .lte('date', range.to)
          .order('date', { ascending: true })
          .order('time', { ascending: true, nullsFirst: true })
          .order('created_at', { ascending: true })
          .order('id') // unique tiebreaker: ties on the sort key can't repeat/drop across pages
          .range(from, to)
      )
      if (err) { setError(err); setExporting(false); return }
      result.trades = trades
      parts.push({ key: 'trades', csvPrefix: 'trades', errLabel: 'trades' })
    }

    if (includeJournal) {
      const { data: entries, error: err } = await fetchAllRows((from, to) =>
        supabase
          .from('journal_entries')
          .select('*')
          .eq('user_id', user.id)
          .gte('date', range.from)
          .lte('date', range.to)
          .order('date', { ascending: true })
          .order('id') // unique tiebreaker: ties on the sort key can't repeat/drop across pages
          .range(from, to)
      )
      if (err) { setError(err); setExporting(false); return }
      result.journal = entries
      parts.push({ key: 'journal', csvPrefix: 'journal', errLabel: 'journal entries' })
    }

    if (includeBacktest) {
      // Fully separate table from `trades` (see the migration's own comment) — pulled
      // in here only when explicitly asked for, so a plain "export my trades" run
      // never accidentally blends hypothetical backtest P&L into real numbers.
      const { data: backtest, error: err } = await fetchAllRows((from, to) =>
        supabase
          .from('backtest_trades')
          .select('*')
          .eq('user_id', user.id)
          .gte('date', range.from)
          .lte('date', range.to)
          .order('date', { ascending: true })
          .order('time', { ascending: true, nullsFirst: true })
          .order('created_at', { ascending: true })
          .order('id') // unique tiebreaker: ties on the sort key can't repeat/drop across pages
          .range(from, to)
      )
      if (err) { setError(err); setExporting(false); return }
      result.backtest_trades = backtest
      parts.push({ key: 'backtest_trades', csvPrefix: 'backtest', errLabel: 'backtest trades' })
    }

    // Nothing in range → say so instead of downloading a 0-byte file that reads as
    // "my data is gone". Keep the modal open so the user can adjust the range.
    const counts = parts.map(p => ({ ...p, count: (result[p.key] as unknown[] | undefined)?.length ?? 0 }))
    if (counts.every(p => p.count === 0)) {
      const labels = counts.map(p => p.errLabel)
      const joined = labels.length <= 1 ? (labels[0] ?? '') : `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`
      setError(`No ${joined} between ${range.from} and ${range.to}`)
      setExporting(false)
      return
    }

    const label = quick ? quick.label : useCustom ? `${range.from}_${range.to}` : `${year}-${String(month + 1).padStart(2, '0')}`

    if (format === 'json') {
      triggerDownload(JSON.stringify(result, null, 2), `trading-journal-${label}.json`, 'application/json')
    } else {
      // Stagger back-to-back downloads — browsers suppress multiple triggered in the
      // same tick. Each non-empty part becomes its own CSV file.
      let delay = 0
      for (const p of counts) {
        if (p.count === 0) continue
        const csv = toCSV(result[p.key] as Record<string, unknown>[])
        const filename = `${p.csvPrefix}-${label}.csv`
        if (delay === 0) triggerDownload(csv, filename, 'text/csv')
        else setTimeout(() => triggerDownload(csv, filename, 'text/csv'), delay)
        delay += 350
      }
    }

    setExporting(false)
    onClose()
  }

  const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }
  const labelStyle = { color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase' as const, letterSpacing: '0.05em' }

  const titleId = useId()
  // Escape closes from anywhere, like the X.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.7)' }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative flex flex-col w-full max-w-md max-h-[90vh] rounded-xl overflow-hidden" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
          <h2 id={titleId} className="font-semibold text-lg flex items-center gap-2"><Download size={18} /> Export Data</h2>
          <button onClick={onClose} aria-label="Close" className="p-1 rounded hover:opacity-70"><X size={18} /></button>
        </div>

        {/* Body scrolls (header/footer stay put) when the modal is taller than the
            viewport, e.g. on a phone — otherwise Export/Cancel end up off-screen. */}
        <div className="overflow-y-auto flex-1 px-6 py-5 space-y-5">
          {/* Year + month picker */}
          {/* Quick ranges */}
          <div className="space-y-1.5">
            <label style={labelStyle}>Quick Range</label>
            <div className="flex gap-1">
              {([['all', 'All Time'], ['ytd', 'Year to Date'], ['3m', 'Last 3 Months']] as const).map(([v, l]) => (
                <button key={v} onClick={() => { setQuickRange(q => q === v ? null : v); setUseCustom(false) }}
                  className="flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors"
                  style={{ background: quickRange === v ? 'var(--accent)' : 'var(--bg)', color: quickRange === v ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                  {l}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2" style={{ opacity: quickRange ? 0.45 : 1 }}>
            <div className="flex items-center justify-between">
              <label style={labelStyle}>Month</label>
              <div className="flex items-center gap-2">
                <button onClick={() => setYear(y => y - 1)} className="px-2 py-1 rounded text-xs" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>←</button>
                <span className="text-sm font-semibold w-12 text-center">{year}</span>
                <button onClick={() => setYear(y => y + 1)} className="px-2 py-1 rounded text-xs" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>→</button>
              </div>
            </div>
            <div className="grid grid-cols-6 gap-1">
              {MONTH_NAMES.map((name, i) => (
                <button key={name} onClick={() => selectMonth(i)}
                  className="py-1.5 rounded text-xs font-semibold transition-colors"
                  style={{ background: !useCustom && !quickRange && month === i ? 'var(--accent)' : 'var(--bg)', color: !useCustom && !quickRange && month === i ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                  {name}
                </button>
              ))}
            </div>
          </div>

          {/* Custom range toggle */}
          <div className="space-y-2">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input type="checkbox" checked={useCustom} onChange={e => { setUseCustom(e.target.checked); if (e.target.checked) setQuickRange(null) }} />
              <span className="text-sm">Custom date range</span>
            </label>
            {useCustom && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label style={labelStyle}>From</label>
                  <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
                <div className="space-y-1">
                  <label style={labelStyle}>To</label>
                  <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
              </div>
            )}
          </div>

          {/* What to export — independent toggles so trades + backtests can go in
              ONE export for side-by-side AI review, not two separate runs. */}
          <div className="space-y-1.5">
            <label style={labelStyle}>Include</label>
            <div className="flex gap-1">
              {([
                ['trades', 'Trades', includeTrades, setIncludeTrades],
                ['journal', 'Journal', includeJournal, setIncludeJournal],
                ['backtest', 'Backtest', includeBacktest, setIncludeBacktest],
              ] as const).map(([key, l, checked, setter]) => (
                <button key={key} onClick={() => setter(v => !v)}
                  className="flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors"
                  style={{ background: checked ? 'var(--accent)' : 'var(--bg)', color: checked ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                  {l}
                </button>
              ))}
            </div>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Backtest trades are hypothetical — include them alongside your real trades to compare what worked in testing against what actually happened live.
            </p>
          </div>

          {/* Format */}
          <div className="space-y-1.5">
            <label style={labelStyle}>Format</label>
            <div className="flex gap-1">
              {([['csv', 'CSV'], ['json', 'JSON']] as const).map(([v, l]) => (
                <button key={v} onClick={() => setFormat(v)}
                  className="flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors"
                  style={{ background: format === v ? 'var(--accent)' : 'var(--bg)', color: format === v ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                  {l}
                </button>
              ))}
            </div>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {format === 'json' ? 'Single file with everything selected above. Paste into Claude for AI review.' : 'One CSV per type. Works with Excel/Google Sheets.'}
            </p>
          </div>

          {error && <p className="text-sm" style={{ color: 'var(--red)' }}>{error}</p>}
        </div>

        <div className="flex justify-end gap-3 px-6 py-4 shrink-0" style={{ borderTop: '1px solid var(--border)' }}>
          <button onClick={onClose} className="px-5 py-2 rounded-lg text-sm" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>Cancel</button>
          <button onClick={handleExport} disabled={exporting} className="px-5 py-2 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--accent)', color: '#000' }}>
            {exporting ? 'Exporting...' : 'Export'}
          </button>
        </div>
      </div>
    </div>
  )
}
