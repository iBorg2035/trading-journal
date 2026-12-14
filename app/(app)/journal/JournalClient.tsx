'use client'

import { signedUsd, usd } from '@/lib/format'
import { useState, useMemo, useCallback, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, Plus, Trash2, Image as ImageIcon, Upload, X, Paperclip, Check } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import TradeModal from '@/components/TradeModal'
import NotesField from '@/components/NotesField'
import { isOpenTrade, type JournalEntry, type JournalScreenshot, type Rule, type Trade } from '@/lib/types'
import type { RuleCheckDay } from '@/lib/adherence'
import { tradingDate } from '@/lib/risk'
import { useLeaveGuard } from '@/lib/useLeaveGuard'
import Notebook from '@/components/Notebook'
import { noteDay } from '@/lib/notebook'
import type { NotebookEntry } from '@/lib/types'

interface Props {
  userId: string
  entries: JournalEntry[]
  rules: Rule[]
  ruleDays: RuleCheckDay[]
  trades: Trade[]
  screenshots: JournalScreenshot[]
  today: string
  initialDate: string
  notes: NotebookEntry[]
  notesError: boolean
  // Opened from the Calendar tab or the old /notebook link: start at the Notebook.
  focusNotebook?: boolean
}

const MOODS = ['😣', '😔', '😐', '🙂', '😄']

export default function JournalClient({ userId, entries, rules: initRules, ruleDays, trades, screenshots: initScreenshots, today, initialDate, notes: notebookNotes, notesError, focusNotebook = false }: Props) {
  const router = useRouter()
  const [selectedDate, setSelectedDate] = useState(initialDate)
  const [calYear, setCalYear] = useState(parseInt(initialDate.slice(0, 4)))
  const [calMonth, setCalMonth] = useState(parseInt(initialDate.slice(5, 7)) - 1)
  const [editTrade, setEditTrade] = useState<Trade | null>(null)
  const [localEntries, setLocalEntries] = useState<JournalEntry[]>(entries)
  const localRules = initRules
  const [localScreenshots, setLocalScreenshots] = useState<JournalScreenshot[]>(initScreenshots)
  // Tracks the last `initScreenshots` reference seen — lets a prop change be detected
  // and mirrored into local state during render (React's "adjusting state when a prop
  // changes" pattern), instead of a useEffect setState which would cascade an extra render.
  const [prevInitScreenshots, setPrevInitScreenshots] = useState(initScreenshots)
  // Rule check-offs per journal day: date -> rule id -> followed. A day appears here
  // only once its checklist has been saved or touched, so an untouched day never
  // records every rule as "broken" (that would poison the adherence analytics).
  const [ruleChecks, setRuleChecks] = useState<Record<string, Record<string, boolean>>>(() => {
    const m: Record<string, Record<string, boolean>> = {}
    for (const d of ruleDays) m[d.date] = Object.fromEntries(d.checks.map(c => [c.rule_id, c.followed]))
    return m
  })
  const dayChecks = ruleChecks[selectedDate]
  // Last SAVED check-offs per day (same shape as ruleChecks) — the baseline the
  // unsaved-changes guard compares against, and what a discarded day reverts to.
  const [savedChecks, setSavedChecks] = useState<Record<string, Record<string, boolean>>>(() => ({ ...ruleChecks }))

  function toggleRule(ruleId: string) {
    setRuleChecks(prev => {
      const day = { ...(prev[selectedDate] ?? {}) }
      day[ruleId] = !day[ruleId]
      return { ...prev, [selectedDate]: day }
    })
  }
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedFlash, setSavedFlash] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [viewImage, setViewImage] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const supabase = createClient()

  // TradeModal uploads/deletes trade-tied screenshots on its own (via router.refresh(),
  // not this component's setLocalScreenshots) — without this, a screenshot attached or
  // removed from inside the trade modal never appears/disappears here until a hard reload.
  if (initScreenshots !== prevInitScreenshots) {
    setPrevInitScreenshots(initScreenshots)
    setLocalScreenshots(initScreenshots)
  }

  const initialEntry = entries.find(e => e.date === initialDate)
  const [mood, setMood] = useState<number | null>(initialEntry?.mood ?? null)
  const [sleep, setSleep] = useState(initialEntry?.sleep_hrs != null ? String(initialEntry.sleep_hrs) : '')
  const [market, setMarket] = useState(initialEntry?.market_conditions ?? '')
  const [notes, setNotes] = useState(initialEntry?.notes ?? '')

  const dayScreenshots = useMemo(
    () => localScreenshots.filter(s => s.date === selectedDate),
    [localScreenshots, selectedDate]
  )
  // The day's trades by TRADING day (18:00 ET rollover), like Calendar/Review/Trades:
  // a Sunday-evening trade belongs to Monday. Only the grouping changes — the trade
  // rows keep their real date, since the trade modal edits them from here.
  const dayTrades = useMemo(() => trades.filter(t => tradingDate(t.date, t.time) === selectedDate), [trades, selectedDate])
  // Trade-tied screenshots render grouped under their trade; the rest are day-level.
  // Matched by trade id, not date: a trade's shots carry the trade's calendar date,
  // which differs from the trading day for evening trades.
  const tradeShotGroups = useMemo(() => {
    const groups: { trade: Trade; shots: JournalScreenshot[] }[] = []
    for (const t of dayTrades) {
      const shots = localScreenshots.filter(s => s.trade_id === t.id)
      if (shots.length > 0) groups.push({ trade: t, shots })
    }
    return groups
  }, [dayTrades, localScreenshots])
  const dayLevelShots = useMemo(
    () => dayScreenshots.filter(s => s.trade_id == null),
    [dayScreenshots]
  )

  // Sync form when date changes
  const loadEntry = useCallback((date: string) => {
    const e = localEntries.find(x => x.date === date)
    setMood(e?.mood ?? null)
    setSleep(e?.sleep_hrs != null ? String(e.sleep_hrs) : '')
    setMarket(e?.market_conditions ?? '')
    setNotes(e?.notes ?? '')
  }, [localEntries])

  // Unsaved-changes guard: the form differs from what's saved for this day. Values
  // are normalized the way saveEntry() writes them, so a saved form reads as clean
  // (e.g. "7.50" typed vs 7.5 stored). Rule ticks compare per rule with a missing
  // tick = false, so a never-touched day is never dirty.
  const savedEntry = localEntries.find(e => e.date === selectedDate)
  const savedDayChecks = savedChecks[selectedDate] ?? {}
  const curDayChecks = dayChecks ?? {}
  const isDirty =
    mood !== (savedEntry?.mood ?? null) ||
    (sleep ? parseFloat(sleep) : null) !== (savedEntry?.sleep_hrs != null ? Number(savedEntry.sleep_hrs) : null) ||
    (market || null) !== (savedEntry?.market_conditions || null) ||
    (notes || null) !== (savedEntry?.notes || null) ||
    localRules.some(r => !!curDayChecks[r.id] !== !!savedDayChecks[r.id])

  // Escape closes the screenshot lightbox from anywhere while it's open.
  useEffect(() => {
    if (!viewImage) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setViewImage(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [viewImage])

  // Sidebar/header links and tab close/reload ask first while there are unsaved changes.
  useLeaveGuard(isDirty, 'You have unsaved changes for this day. Leave without saving?')

  function selectDate(date: string) {
    if (date === selectedDate) return
    if (isDirty) {
      if (!window.confirm('You have unsaved changes for this day. Discard them?')) return
      // Revert this day's ticks to the saved state — otherwise the unsaved ticks would
      // linger in ruleChecks and reappear (and get saved) when coming back to the day.
      const prevDate = selectedDate
      setRuleChecks(prev => {
        const next = { ...prev }
        if (savedChecks[prevDate]) next[prevDate] = savedChecks[prevDate]
        else delete next[prevDate]
        return next
      })
    }
    setSelectedDate(date)
    loadEntry(date)
    // Picked from outside the mini calendar (the Notebook's day list): show its month.
    setCalYear(parseInt(date.slice(0, 4)))
    setCalMonth(parseInt(date.slice(5, 7)) - 1)
  }

  // Days with notebook notes or screenshots — the mini calendar dots them too, so a
  // date with notes can be found and clicked.
  const [noteCounts, setNoteCounts] = useState(() => countNotesByDay(notebookNotes))
  const onNotesChange = useCallback((list: NotebookEntry[]) => setNoteCounts(countNotesByDay(list)), [])
  const shotDays = useMemo(() => new Set(localScreenshots.map(s => s.date)), [localScreenshots])
  const dayNoteCount = noteCounts.get(selectedDate) ?? 0
  const scrollToNotebook = () => document.getElementById('notebook')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  // Opened from a Calendar-tab day (?focus=notebook) or a #notebook link: start at
  // the Notebook. The trades for the day stay in the left column.
  useEffect(() => {
    if (focusNotebook || window.location.hash === '#notebook') document.getElementById('notebook')?.scrollIntoView({ block: 'start' })
  }, [focusNotebook])

  const MAX_UPLOAD_BYTES = 10 * 1024 * 1024 // 10 MB

  async function uploadScreenshot(file: File) {
    setUploadError(null)
    // Validate client-side — accept="image/*" is only a picker hint and is bypassable
    // via drag-drop / paste. Backend bucket limits should mirror this.
    if (!file.type.startsWith('image/')) { setUploadError('Only image files can be uploaded'); return }
    if (file.size > MAX_UPLOAD_BYTES) { setUploadError('Image is too large (max 10 MB)'); return }

    setUploading(true)
    const ext = file.name.split('.').pop() || 'png'
    const path = `${userId}/${selectedDate}/${crypto.randomUUID()}.${ext}`
    const { error: uploadErr } = await supabase.storage
      .from('journal-screenshots')
      .upload(path, file, { contentType: file.type })
    if (uploadErr) { setUploadError('Upload failed, please try again'); setUploading(false); return }

    const entry = localEntries.find(e => e.date === selectedDate)
    const { data, error: dbErr } = await supabase
      .from('journal_screenshots')
      .insert({
        user_id: userId,
        journal_entry_id: entry?.id ?? null,
        date: selectedDate,
        storage_path: path,
        filename: file.name,
      })
      .select()
      .single()
    if (dbErr || !data) {
      // Clean up the orphaned object so storage and DB stay consistent
      await supabase.storage.from('journal-screenshots').remove([path])
      setUploadError('Could not save screenshot')
      setUploading(false)
      return
    }
    setLocalScreenshots(prev => [...prev, data])
    setUploading(false)
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files
    if (!files) return
    for (const file of Array.from(files)) {
      await uploadScreenshot(file)
    }
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  // Window-level paste: the advertised "copy a chart, hit Ctrl+V" flow must work no
  // matter where focus sits — a paste handler on the screenshots card only fires when
  // focus happens to be inside that card. Text pastes pass through untouched.
  //
  // The listener itself is registered ONCE (empty deps) — re-adding/removing a
  // window listener on every render was wasteful. Freshness (editTrade, selectedDate,
  // etc., all captured inside uploadScreenshot's closure) comes from a ref updated
  // every render instead, so the mounted listener always calls through to current state.
  const pasteHandlerRef = useRef<(e: ClipboardEvent) => void>(() => {})
  // Refs can't be written during render (react-hooks/refs) — refresh it in an effect
  // instead. No deps array: this runs after every render, same as writing inline
  // would have, but from a permitted spot. Just a function assignment, so it's cheap.
  useEffect(() => {
    pasteHandlerRef.current = (e: ClipboardEvent) => {
      // The trade modal owns paste-to-attach while it's open — without this, a chart
      // pasted for the trade being edited would ALSO land here as a day-level shot.
      if (editTrade) return
      const items = e.clipboardData?.items
      if (!items) return
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          e.preventDefault()
          const file = item.getAsFile()
          if (file) uploadScreenshot(file)
        }
      }
    }
  })
  useEffect(() => {
    function onWindowPaste(e: ClipboardEvent) { pasteHandlerRef.current(e) }
    window.addEventListener('paste', onWindowPaste)
    return () => window.removeEventListener('paste', onWindowPaste)
  }, [])

  async function deleteScreenshot(screenshot: JournalScreenshot) {
    // DB row first (same order as TradeModal.deleteShot): if the DB delete fails the
    // file survives and the thumbnail keeps working. Storage first + a failed DB
    // delete would leave a row pointing at a dead path — permanently broken.
    const { error: dbErr } = await supabase.from('journal_screenshots').delete().eq('id', screenshot.id)
    if (dbErr) { setUploadError('Could not delete screenshot'); return }
    const { error: storageErr } = await supabase.storage.from('journal-screenshots').remove([screenshot.storage_path])
    if (storageErr) { setUploadError('Screenshot removed, but the file may still be using storage space') }
    setLocalScreenshots(prev => prev.filter(s => s.id !== screenshot.id))
  }

  async function getSignedUrl(path: string): Promise<string | null> {
    // 24h TTL — day traders keep this tab open all session; a 1h URL breaks thumbnails
    // mid-day with no retry path short of a hard reload.
    const { data, error } = await supabase.storage.from('journal-screenshots').createSignedUrl(path, 86400)
    if (error || !data?.signedUrl) return null
    return data.signedUrl
  }

  async function saveEntry() {
    setSaving(true)
    setSaveError(null)
    setSavedFlash(false)
    const payload = {
      user_id: userId,
      date: selectedDate,
      mood: mood,
      sleep_hrs: sleep ? parseFloat(sleep) : null,
      market_conditions: market || null,
      notes: notes || null,
    }
    const { data, error } = await supabase
      .from('journal_entries')
      .upsert(payload, { onConflict: 'user_id,date' })
      .select()
      .single()
    let rulesError = false
    if (!error && data && dayChecks && localRules.length > 0) {
      const { error: rErr } = await supabase
        .from('journal_rules')
        .upsert(
          localRules.map(r => ({ journal_entry_id: data.id, rule_id: r.id, followed: !!dayChecks[r.id] })),
          { onConflict: 'journal_entry_id,rule_id' },
        )
      rulesError = !!rErr
      // Saved ticks become the new baseline, so the form reads clean after saving.
      if (!rErr) { const saved = dayChecks; setSavedChecks(prev => ({ ...prev, [selectedDate]: saved })) }
    }
    if (!error && data && rulesError) {
      setLocalEntries(prev => prev.some(e => e.date === selectedDate) ? prev : [...prev, data])
      setSaveError('Entry saved, but the rules checklist did not — please retry')
    } else if (!error && data) {
      setLocalEntries(prev => {
        const idx = prev.findIndex(e => e.date === selectedDate)
        if (idx >= 0) { const n = [...prev]; n[idx] = data; return n }
        return [...prev, data]
      })
      setSavedFlash(true)
      setTimeout(() => setSavedFlash(false), 2500)
    } else {
      // A swallowed failure here means a lost reflection the trader believes was saved.
      setSaveError('Could not save entry — please retry')
    }
    setSaving(false)
  }



  const monthName = new Date(calYear, calMonth).toLocaleString('default', { month: 'long' })
  const firstDay = new Date(calYear, calMonth, 1).getDay()
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate()

  const fmtDate = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }

  return (
    // Below lg the two columns stack and the whole view scrolls; lg+ is unchanged.
    <div className="flex flex-col lg:flex-row h-full overflow-y-auto lg:overflow-visible">
      {/* Left: calendar + trades */}
      <div className="w-full lg:w-80 flex flex-col shrink-0 lg:overflow-y-auto p-4 lg:p-6 space-y-4" style={{ borderRight: '1px solid var(--border)' }}>
        {/* Mini calendar */}
        <div className="rounded-xl overflow-hidden" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: '1px solid var(--border)' }}>
            <button aria-label="Previous month" onClick={() => { if (calMonth === 0) { setCalYear(y => y - 1); setCalMonth(11) } else setCalMonth(m => m - 1) }}>
              <ChevronLeft size={14} style={{ color: 'var(--text-muted)' }} />
            </button>
            <span className="text-sm font-semibold">{monthName} {calYear}</span>
            <button aria-label="Next month" onClick={() => { if (calMonth === 11) { setCalYear(y => y + 1); setCalMonth(0) } else setCalMonth(m => m + 1) }}>
              <ChevronRight size={14} style={{ color: 'var(--text-muted)' }} />
            </button>
          </div>
          <div className="p-3">
            <div className="grid grid-cols-7 mb-1">
              {['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => (
                <div key={d} className="text-center text-xs py-1" style={{ color: 'var(--text-muted)' }}>{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-0.5">
              {Array.from({ length: firstDay }, (_, i) => <div key={`e${i}`} />)}
              {Array.from({ length: daysInMonth }, (_, i) => {
                const d = i + 1
                const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
                const isSelected = dateStr === selectedDate
                const isToday = dateStr === today
                const hasEntry = localEntries.some(e => e.date === dateStr) || noteCounts.has(dateStr) || shotDays.has(dateStr)
                return (
                  <button key={d} onClick={() => selectDate(dateStr)}
                    className="aspect-square flex items-center justify-center text-xs rounded-full transition-colors relative"
                    style={{
                      background: isSelected ? 'var(--green)' : 'transparent',
                      color: isSelected ? '#000' : isToday ? 'var(--green)' : 'var(--text)',
                      fontWeight: isToday || isSelected ? 600 : 400,
                      outline: isToday && !isSelected ? '1px solid var(--green)' : 'none',
                    }}>
                    {d}
                    {hasEntry && !isSelected && <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full" style={{ background: 'var(--green)' }} />}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Trades on selected day */}
        <div className="rounded-xl overflow-hidden" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <div className="px-4 py-3 text-xs uppercase tracking-wider" style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            Trades on {selectedDate.slice(5).replace('-', '/')}
          </div>
          {dayTrades.length === 0 ? (
            <p className="px-4 py-4 text-sm" style={{ color: 'var(--text-muted)' }}>No trades this day.</p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {dayTrades.map(t => {
                const isOpen = isOpenTrade(t)
                const pnl = t.net_pnl ?? 0
                const win = pnl > 0
                const shotCount = localScreenshots.filter(s => s.trade_id === t.id).length
                return (
                  <div key={t.id} onClick={() => setEditTrade(t)}
                    className="px-4 py-3 cursor-pointer hover:opacity-80 transition-opacity"
                    title="Open trade details">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div>
                          <span className="font-semibold text-sm">{t.symbol}</span>
                          <span className="ml-2 text-xs capitalize" style={{ color: 'var(--text-muted)' }}>{t.side}</span>
                          {t.time && <span className="ml-2 text-xs" style={{ color: 'var(--text-muted)' }}>{t.time.slice(0, 5)}</span>}
                        </div>
                        {shotCount > 0 && (
                          <span className="flex items-center gap-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                            <Paperclip size={11} />{shotCount}
                          </span>
                        )}
                      </div>
                      {isOpen ? (
                        <span className="px-2 py-0.5 rounded text-xs font-semibold" style={{ background: 'rgba(96,165,250,0.15)', color: '#60a5fa' }}>OPEN</span>
                      ) : (
                        <span className="text-sm font-semibold" style={{ color: win ? 'var(--green)' : 'var(--red)' }}>
                          {signedUsd(pnl)}
                        </span>
                      )}
                    </div>
                    {/* Inline reflection — the trade's own tags/notes, right in the day view */}
                    {t.setup_tags && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {t.setup_tags.split(',').map(s => s.trim()).filter(Boolean).map(tag => (
                          <span key={tag} className="px-1.5 py-0.5 rounded text-xs" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>{tag}</span>
                        ))}
                      </div>
                    )}
                    {t.notes && (
                      <p className="text-xs mt-1.5 whitespace-pre-wrap" style={{ color: 'var(--text-muted)', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {t.notes}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right: journal form */}
      <div className="lg:flex-1 lg:overflow-y-auto p-4 lg:p-8 space-y-6">
        <h2 className="text-xl font-semibold">{fmtDate(selectedDate)}</h2>
        {(dayNoteCount > 0 || dayScreenshots.length > 0) && (
          <button onClick={scrollToNotebook} className="-mt-4 text-xs underline" style={{ color: 'var(--text-muted)' }}>
            {[dayNoteCount > 0 && `${dayNoteCount} note${dayNoteCount > 1 ? 's' : ''}`, dayScreenshots.length > 0 && `${dayScreenshots.length} screenshot${dayScreenshots.length > 1 ? 's' : ''}`].filter(Boolean).join(' · ')} on this day — jump to Notebook ↓
          </button>
        )}

        {/* Mood, Sleep, Market */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <p className="text-xs uppercase tracking-wider mb-3" style={{ color: 'var(--text-muted)' }}>Mood</p>
            <div className="flex gap-2">
              {MOODS.map((emoji, idx) => (
                <button key={idx} onClick={() => setMood(mood === idx + 1 ? null : idx + 1)}
                  className="text-2xl transition-all"
                  style={{ opacity: mood !== null && mood !== idx + 1 ? 0.3 : 1 }}>
                  {emoji}
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <p className="text-xs uppercase tracking-wider mb-3" style={{ color: 'var(--text-muted)' }}>Sleep (hrs)</p>
            <input type="number" step="0.5" min="0" max="24" value={sleep} onChange={e => setSleep(e.target.value)}
              placeholder="--" className="w-full px-3 py-2 text-sm" style={inputStyle} />
          </div>
          <div className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <p className="text-xs uppercase tracking-wider mb-3" style={{ color: 'var(--text-muted)' }}>Market Conditions</p>
            <select value={market} onChange={e => setMarket(e.target.value)} className="w-full px-3 py-2 text-sm" style={{ ...inputStyle, appearance: 'none' as const }}>
              <option value="">—</option>
              <option value="trending">Trending</option>
              <option value="ranging">Ranging</option>
              <option value="volatile">Volatile</option>
              <option value="slow">Slow</option>
            </select>
          </div>
        </div>

        {/* Notes */}
        <div className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <p className="text-xs uppercase tracking-wider mb-3" style={{ color: 'var(--text-muted)' }}>Notes / Reflection</p>
          <NotesField value={notes} onChange={setNotes} rows={6}
            placeholder="What did you learn today? Any mistakes, wins, patterns to watch? (Tables pasted from a website or spreadsheet keep their columns.)"
            className="w-full px-3 py-2 text-sm resize-none" style={inputStyle} />
        </div>

        {/* Screenshots */}
        <div className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Screenshots</p>
            <button onClick={() => fileInputRef.current?.click()} disabled={uploading}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50"
              style={{ background: 'var(--green)', color: '#000' }}>
              <Upload size={12} />
              {uploading ? 'Uploading...' : 'Upload'}
            </button>
          </div>
          <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleFileSelect} className="hidden" />
          {uploadError && <p className="text-xs mb-3" style={{ color: 'var(--red)' }}>{uploadError}</p>}
          {/* Per-trade screenshots — attached from the trade modal, shown under the
              trade they belong to instead of bunched into one anonymous pile. */}
          {tradeShotGroups.map(({ trade: t, shots }) => (
            <div key={t.id} className="mb-4">
              <button onClick={() => setEditTrade(t)} className="flex items-center gap-2 mb-2 text-xs hover:opacity-80" style={{ color: 'var(--text-muted)' }}>
                <Paperclip size={11} />
                <span className="font-semibold" style={{ color: 'var(--text)' }}>{t.symbol}</span>
                <span className="capitalize">{t.side}</span>
                {t.time && <span>@ {t.time.slice(0, 5)}</span>}
                {t.net_pnl != null && (
                  <span style={{ color: t.net_pnl > 0 ? 'var(--green)' : 'var(--red)' }}>
                    {t.net_pnl > 0 ? signedUsd(t.net_pnl) : usd(t.net_pnl)}
                  </span>
                )}
              </button>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {shots.map(ss => (
                  <ScreenshotThumb key={ss.id} screenshot={ss} onView={async () => {
                    const url = await getSignedUrl(ss.storage_path)
                    if (!url) { setUploadError('Could not load screenshot'); return }
                    setViewImage(url)
                  }} onDelete={() => deleteScreenshot(ss)} />
                ))}
              </div>
            </div>
          ))}

          {tradeShotGroups.length > 0 && (
            <p className="text-xs uppercase tracking-wider mb-2 mt-4" style={{ color: 'var(--text-muted)' }}>Day Screenshots</p>
          )}
          {dayLevelShots.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 rounded-lg"
              style={{ border: '2px dashed var(--border)' }}
              onDragOver={e => e.preventDefault()}
              onDrop={e => {
                e.preventDefault()
                const files = e.dataTransfer.files
                for (const file of Array.from(files)) {
                  if (file.type.startsWith('image/')) uploadScreenshot(file)
                }
              }}>
              <ImageIcon size={24} style={{ color: 'var(--text-muted)' }} />
              <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>Drag & drop, paste, or click Upload</p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Day-level charts &amp; notes — attach trade-specific ones from the trade itself</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {dayLevelShots.map(ss => (
                <ScreenshotThumb key={ss.id} screenshot={ss} onView={async () => {
                  const url = await getSignedUrl(ss.storage_path)
                  if (!url) { setUploadError('Could not load screenshot'); return }
                  setViewImage(url)
                }} onDelete={() => deleteScreenshot(ss)} />
              ))}
              <button onClick={() => fileInputRef.current?.click()}
                className="aspect-video rounded-lg flex flex-col items-center justify-center gap-1"
                style={{ border: '2px dashed var(--border)' }}
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault()
                  const files = e.dataTransfer.files
                  for (const file of Array.from(files)) {
                    if (file.type.startsWith('image/')) uploadScreenshot(file)
                  }
                }}>
                <Plus size={16} style={{ color: 'var(--text-muted)' }} />
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Add</span>
              </button>
            </div>
          )}
        </div>

        {/* Rules checklist */}
        <div className="rounded-xl p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <p className="text-xs uppercase tracking-wider mb-3" style={{ color: 'var(--text-muted)' }}>Rules Checklist</p>
          <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>
            Tick each rule you followed today, then Save Entry. Analytics compares your P&amp;L on days you followed every rule vs. days you broke one.
          </p>
          {localRules.length === 0 && (
            <p className="text-sm mb-4" style={{ color: 'var(--text-muted)' }}>No rules yet. Add your daily rules on the Trading Plan page.</p>
          )}
          {localRules.length > 0 && (
            <div className="flex items-center gap-3 mb-3">
              <p className="text-xs" style={{ color: dayChecks ? 'var(--green)' : 'var(--text-muted)' }}>
                {dayChecks
                  ? `${localRules.filter(r => dayChecks[r.id]).length} of ${localRules.length} followed`
                  : 'Not recorded for this day yet'}
              </p>
              {/* A day where every rule was broken has nothing to tick — this records it explicitly. */}
              {!dayChecks && (
                <button onClick={() => setRuleChecks(prev => ({ ...prev, [selectedDate]: {} }))}
                  className="text-xs underline" style={{ color: 'var(--text-muted)' }}>
                  None followed
                </button>
              )}
            </div>
          )}
          <div className="space-y-2 mb-4">
            {localRules.map(rule => (
              <div key={rule.id} className="flex items-center gap-3 group">
                <button onClick={() => toggleRule(rule.id)} role="checkbox" aria-checked={!!dayChecks?.[rule.id]}
                  className="w-5 h-5 rounded flex items-center justify-center shrink-0 transition-colors"
                  style={{ background: dayChecks?.[rule.id] ? 'var(--green)' : 'var(--bg)', border: `1px solid ${dayChecks?.[rule.id] ? 'var(--green)' : 'var(--border)'}` }}>
                  {dayChecks?.[rule.id] && <Check size={13} color="#000" strokeWidth={3} />}
                </button>
                <span className="text-sm flex-1 cursor-pointer select-none" onClick={() => toggleRule(rule.id)}>{rule.name}</span>
              </div>
            ))}
          </div>
          <Link href="/plan" className="text-xs underline" style={{ color: 'var(--text-muted)' }}>Add or edit rules on the Trading Plan page</Link>
        </div>

        <div className="flex justify-end items-center gap-3">
          {saveError && <p className="text-sm" style={{ color: 'var(--red)' }}>{saveError}</p>}
          {savedFlash && <p className="text-sm" style={{ color: 'var(--green)' }}>Saved ✓</p>}
          <button onClick={saveEntry} disabled={saving}
            className="px-6 py-2.5 rounded-lg text-sm font-semibold disabled:opacity-50"
            style={{ background: 'var(--green)', color: '#000' }}>
            {saving ? 'Saving...' : 'Save Entry'}
          </button>
        </div>

        {/* Notebook — quick notes for the day picked on the calendar, with that day's
            screenshots (trade and day-level) above them. */}
        {notesError && (
          <p className="text-sm" style={{ color: 'var(--red)' }}>Could not load your notebook notes. Reload the page to try again.</p>
        )}
        <Notebook userId={userId} initialEntries={notebookNotes} today={today} loadError={notesError}
          day={selectedDate} onSelectDay={selectDate} onEntriesChange={onNotesChange}>
          {dayScreenshots.length > 0 && (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mb-3">
              {dayScreenshots.map(ss => (
                <ScreenshotThumb key={ss.id} screenshot={ss} onView={async () => {
                  const url = await getSignedUrl(ss.storage_path)
                  if (!url) { setUploadError('Could not load screenshot'); return }
                  setViewImage(url)
                }} />
              ))}
            </div>
          )}
        </Notebook>
      </div>

      {/* Trade modal — view/edit/close a trade straight from the journal */}
      {editTrade && (
        <TradeModal
          trade={editTrade}
          onClose={() => setEditTrade(null)}
          onSaved={() => { setEditTrade(null); router.refresh() }}
          onDeleted={() => { setEditTrade(null); router.refresh() }}
        />
      )}

      {/* Lightbox */}
      {viewImage && (
        <div role="dialog" aria-modal="true" aria-label="Screenshot" className="fixed inset-0 z-50 flex items-center justify-center p-8" style={{ background: 'rgba(0,0,0,0.85)' }} onClick={() => setViewImage(null)}>
          <button aria-label="Close screenshot" className="absolute top-6 right-6 p-2 rounded-lg" style={{ background: 'var(--bg-card)' }} onClick={() => setViewImage(null)}>
            <X size={20} />
          </button>
          <img src={viewImage} alt="Screenshot" className="max-w-full max-h-full rounded-lg object-contain" onClick={e => e.stopPropagation()} />
        </div>
      )}
    </div>
  )
}

// Notebook notes per ET calendar day.
function countNotesByDay(list: NotebookEntry[]) {
  const m = new Map<string, number>()
  for (const n of list) { const d = noteDay(n.created_at); m.set(d, (m.get(d) ?? 0) + 1) }
  return m
}

// onDelete omitted = read-only thumbnail (the Notebook's copy of the day's screenshots).
function ScreenshotThumb({ screenshot, onView, onDelete }: { screenshot: JournalScreenshot; onView: () => void; onDelete?: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const retried = useRef(false)

  useEffect(() => {
    let active = true
    const supabase = createClient()
    supabase.storage.from('journal-screenshots').createSignedUrl(screenshot.storage_path, 86400).then(({ data }) => {
      if (active && data?.signedUrl) setUrl(data.signedUrl)
    })
    return () => { active = false }
  }, [screenshot.storage_path])

  // If the signed URL expires while the tab is open, re-sign once instead of showing
  // a broken image for the rest of the session.
  function handleImgError() {
    if (retried.current) return
    retried.current = true
    const supabase = createClient()
    supabase.storage.from('journal-screenshots').createSignedUrl(screenshot.storage_path, 86400).then(({ data }) => {
      if (data?.signedUrl) setUrl(data.signedUrl)
    })
  }

  return (
    <div className="relative group aspect-video rounded-lg overflow-hidden cursor-pointer" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }} onClick={onView}>
      {url ? (
        <img src={url} alt={screenshot.filename} className="w-full h-full object-cover" onError={handleImgError} />
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          <ImageIcon size={20} style={{ color: 'var(--text-muted)' }} />
        </div>
      )}
      {onDelete && <button onClick={e => { e.stopPropagation(); onDelete() }} aria-label="Delete screenshot"
        className="absolute top-1 right-1 p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity"
        style={{ background: 'rgba(0,0,0,0.7)' }}>
        <Trash2 size={12} style={{ color: 'var(--red)' }} />
      </button>}
      <div className="absolute bottom-0 left-0 right-0 px-2 py-1 text-xs truncate opacity-0 group-hover:opacity-100 transition-opacity" style={{ background: 'rgba(0,0,0,0.7)', color: 'var(--text-muted)' }}>
        {screenshot.filename}
      </div>
    </div>
  )
}
