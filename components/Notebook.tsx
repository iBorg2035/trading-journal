'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Trash2, Pencil, Send, NotebookPen } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { fetchAll } from '@/lib/supabase/fetchAll'
import type { NotebookEntry } from '@/lib/types'
import { noteDay, fmtNoteTime, fmtDayKey } from '@/lib/notebook'
import { etCalendarDate } from '@/lib/risk'
import { useLeaveGuard } from '@/lib/useLeaveGuard'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }
const DRAFT_KEY = 'tj-notebook-draft'

// Enter while an IME (Japanese/Chinese/Korean) is composing confirms the word, not
// the note. keyCode 229 covers Safari, which reports isComposing late.
const isComposing = (e: React.KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229

// Touch-first device (phone/tablet): no Shift+Enter, so plain Enter adds a line there.
// useSyncExternalStore: the server snapshot (false) is used for hydration, then the
// real value — no mismatch.
const COARSE = '(pointer: coarse)'
function subscribeCoarse(cb: () => void) {
  const mq = window.matchMedia(COARSE)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}
const useTouch = () => useSyncExternalStore(subscribeCoarse, () => window.matchMedia(COARSE).matches, () => false)

// sessionStorage can throw (private mode, blocked storage) — never let that break typing.
function readDraft(): string {
  try { return sessionStorage.getItem(DRAFT_KEY) ?? '' } catch { return '' }
}
function writeDraft(v: string) {
  try { if (v) sessionStorage.setItem(DRAFT_KEY, v); else sessionStorage.removeItem(DRAFT_KEY) } catch { /* ignore */ }
}

type SaveResult = { error?: string; gone?: boolean }

function NoteRow({ entry, onSave, onDelete, onSaveAsNew, onDiscard, onDirty }: {
  entry: NotebookEntry
  onSave: (id: string, note: string) => Promise<SaveResult>
  onDelete: (id: string) => Promise<string | null>
  onSaveAsNew: (oldId: string, note: string) => Promise<string | null>
  onDiscard: (id: string) => void
  onDirty: (id: string, dirty: boolean) => void
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(entry.note)
  const [saving, setSaving] = useState(false)
  // Errors show on the note they belong to, not up by the composer.
  const [error, setError] = useState('')
  // The row was deleted elsewhere: keep the editor (and the typed text) and offer
  // to save it as a new note instead of silently dropping it.
  const [gone, setGone] = useState(false)

  const dirty = editing && text.trim() !== entry.note
  useEffect(() => {
    onDirty(entry.id, dirty)
  }, [entry.id, dirty, onDirty])
  useEffect(() => () => onDirty(entry.id, false), [entry.id, onDirty])

  function startEdit() {
    setText(entry.note)
    setError('')
    setEditing(true)
  }

  function cancel() {
    setError('')
    setEditing(false)
  }

  async function save() {
    const trimmed = text.trim()
    if (!trimmed || trimmed === entry.note) { cancel(); return }
    setSaving(true)
    const res = await onSave(entry.id, trimmed)
    setSaving(false)
    // On failure the editor stays open with the text, so nothing typed is lost.
    if (res.error) { setError(res.error); if (res.gone) setGone(true) }
    else { setError(''); setEditing(false) }
  }

  async function saveAsNew() {
    const trimmed = text.trim()
    if (!trimmed) return
    setSaving(true)
    const err = await onSaveAsNew(entry.id, trimmed)
    setSaving(false)
    if (err) setError(err)
  }

  async function remove() {
    setError('')
    const err = await onDelete(entry.id)
    if (err) setError(err)
  }

  const edited = entry.updated_at !== entry.created_at

  if (editing) {
    return (
      <div className="rounded-lg px-3 py-2.5 space-y-2" style={{ background: 'var(--bg)' }}>
        {/* Read-only while saving: keystrokes after Save would otherwise be dropped
            when the editor closes with the text captured at the click. */}
        <textarea value={text} onChange={e => setText(e.target.value)} readOnly={saving} rows={Math.min(8, Math.max(2, text.split('\n').length))}
          autoFocus aria-label="Edit note" className="w-full px-2 py-1.5 text-sm resize-none" style={inputStyle} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {error && <span className="text-xs mr-auto" style={{ color: 'var(--red)' }}>{error}</span>}
          {gone ? (
            <>
              <button onClick={() => onDiscard(entry.id)} disabled={saving} className="px-3 py-1 rounded-lg text-xs disabled:opacity-50" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>Discard</button>
              <button onClick={saveAsNew} disabled={saving || !text.trim()} className="px-3 py-1 rounded-lg text-xs font-semibold disabled:opacity-50" style={{ background: 'var(--accent)', color: '#000' }}>
                {saving ? 'Saving...' : 'Save as new note'}
              </button>
            </>
          ) : (
            <>
              {/* Disabled mid-save: closing the editor then would drop the text if the save fails. */}
              <button onClick={cancel} disabled={saving} className="px-3 py-1 rounded-lg text-xs disabled:opacity-50" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>Cancel</button>
              <button onClick={save} disabled={saving || !text.trim()} className="px-3 py-1 rounded-lg text-xs font-semibold disabled:opacity-50" style={{ background: 'var(--accent)', color: '#000' }}>
                {saving ? 'Saving...' : 'Save'}
              </button>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="group rounded-lg px-3 py-2.5" style={{ background: 'var(--bg)' }}>
      <div className="flex items-start gap-3">
        <span className="text-xs tabular-nums shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>{fmtNoteTime(entry.created_at)}</span>
        <p className="text-sm flex-1 whitespace-pre-wrap break-words min-w-0">{entry.note}{edited && <span className="ml-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>(edited)</span>}</p>
        {/* Hidden-until-hover only where hover exists (mouse/trackpad). On touch
            screens of any size — phones and iPads in landscape alike — they're
            always visible. Keyboard focus reveals them too. */}
        <div className="flex items-center gap-1 shrink-0 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100">
          <button onClick={startEdit} title="Edit" aria-label="Edit note" className="p-1" style={{ color: 'var(--text-muted)' }}><Pencil size={13} /></button>
          <button onClick={remove} title="Delete" aria-label="Delete note" className="p-1" style={{ color: 'var(--text-muted)' }}><Trash2 size={13} /></button>
        </div>
      </div>
      {error && <p className="text-xs mt-1" style={{ color: 'var(--red)' }}>{error}</p>}
    </div>
  )
}

// Server renders of the Journal this tab has shown (see the Notebook's mount effect).
const shownRenders = new Set<string>()

// The Notebook, shown at the bottom of the Journal for the day picked on the
// Journal's calendar (it used to be its own tab). `children` is that day's
// screenshots, rendered under the day heading. New notes are always filed under
// today (a note's day is when it was written), so on a past day the composer says so.
export default function Notebook({ userId, initialEntries, today: initialToday, loadError = false, day, onSelectDay, onEntriesChange, renderId, children }: {
  userId: string
  initialEntries: NotebookEntry[]
  today: string // ET calendar date at server render (initial value, so hydration matches)
  loadError?: boolean
  day: string // the Journal's selected date (YYYY-MM-DD, ET calendar date)
  onSelectDay: (day: string) => void
  onEntriesChange?: (entries: NotebookEntry[]) => void
  renderId?: string // unique per server render of the page (see the mount effect)
  children?: React.ReactNode
}) {
  const supabase = useMemo(() => createClient(), [])
  const touch = useTouch()
  const [entries, setEntries] = useState(initialEntries)
  const [draft, setDraftState] = useState('')
  const [adding, setAdding] = useState(false)
  // A ref, not just state: two Enters in the same tick both see adding=false.
  const addingRef = useRef(false)
  // Set by any add/edit/delete — a fresh list fetched on mount must not overwrite it.
  const mutatedRef = useRef(false)
  const [error, setError] = useState('')
  const [dirtyEdits, setDirtyEdits] = useState<Set<string>>(() => new Set())
  const [today, setToday] = useState(initialToday)
  // Set after a note is added while a past day is shown: it went under today.
  const [savedToToday, setSavedToToday] = useState(false)

  // Tell the Journal which days have notes (its calendar marks them).
  useEffect(() => { onEntriesChange?.(entries) }, [entries, onEntriesChange])

  const setDraft = useCallback((v: string | ((d: string) => string)) => {
    setDraftState(prev => {
      const next = typeof v === 'function' ? v(prev) : v
      writeDraft(next)
      return next
    })
  }, [])

  useEffect(() => {
    // Back/forward reuses Next's cached page, so the server list can be from an
    // earlier visit (missing new notes, showing deleted ones). Re-read it on mount —
    // but only for a replay: a server render already shown once (forward navigations
    // always render fresh; staleTimes.dynamic is 0). A fresh render needs no second
    // read of the list the page just loaded. Skipped if the user already changed
    // something meanwhile.
    let cancelled = false
    const replay = !renderId || shownRenders.has(renderId)
    if (renderId) shownRenders.add(renderId)
    if (replay) fetchAll((from, to) => supabase.from('notebook_entries').select('*').eq('user_id', userId)
      .order('created_at', { ascending: false }).order('id').range(from, to), 20000)
      .then(({ data, error: err }) => {
        if (!cancelled && !err && !mutatedRef.current) setEntries(data as NotebookEntry[])
      })
    // An unsent draft survives Back, swipe-back and reloads (per tab).
    const saved = readDraft()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time restore from sessionStorage; reading it during render would mismatch the server HTML
    if (saved) setDraftState(saved)
    return () => { cancelled = true }
  }, [supabase, userId, renderId])

  // Keep "Today" current in a tab left open past midnight ET: poll once a minute and
  // re-check when the tab becomes visible (background timers are throttled).
  useEffect(() => {
    const check = () => setToday(etCalendarDate())
    const id = setInterval(check, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible) }
  }, [])

  const onDirty = useCallback((id: string, dirty: boolean) => {
    setDirtyEdits(prev => {
      if (prev.has(id) === dirty) return prev
      const next = new Set(prev)
      if (dirty) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  // `adding` too: the composer is already cleared while a note is still saving.
  useLeaveGuard(draft.trim() !== '' || adding || dirtyEdits.size > 0, 'You have an unsaved note. Leave without saving?')

  // Grouped by ET calendar day, like Journal entries (newest day first).
  const groups = useMemo(() => {
    const map = new Map<string, NotebookEntry[]>()
    for (const e of entries) {
      const key = noteDay(e.created_at)
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(e)
    }
    return map
  }, [entries])
  const dayEntries = groups.get(day) ?? []
  const otherDays = useMemo(() => Array.from(groups.keys()).filter(d => d !== day).slice(0, 12), [groups, day])
  const viewingToday = day === today

  // supabase-js turns a no-session request into an anon one, so RLS matches 0 rows
  // and it looks exactly like "row not found". Tell the two apart.
  async function signedOut(): Promise<boolean> {
    const { data: { session } } = await supabase.auth.getSession()
    return !session
  }
  const SIGNED_OUT = "You've been signed out. Sign in again, then retry — your text is kept here."

  async function addNote() {
    const note = draft.trim()
    if (!note || addingRef.current) return
    addingRef.current = true
    setAdding(true)
    setError('')
    // Clear right away so typing can continue during the save.
    setDraft('')
    const { data, error: err } = await supabase.from('notebook_entries').insert({ user_id: userId, note }).select().single()
    addingRef.current = false
    setAdding(false)
    if (err || !data) {
      // Put the failed note back AHEAD of anything typed since — never drop it.
      setDraft(d => (d.trim() === '' ? note : `${note}\n${d}`))
      setError(err?.message || 'Could not add note')
      return
    }
    mutatedRef.current = true
    setEntries(e => [data, ...e])
    if (day !== noteDay(data.created_at)) setSavedToToday(true)
  }

  function handleComposerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter' || isComposing(e)) return
    // Cmd/Ctrl+Enter saves everywhere (incl. iPad + hardware keyboard); plain Enter
    // saves only on non-touch devices, where Shift+Enter makes a new line.
    if (e.metaKey || e.ctrlKey || (!e.shiftKey && !touch)) {
      e.preventDefault()
      addNote()
    }
  }

  async function saveNote(id: string, note: string): Promise<SaveResult> {
    const now = new Date().toISOString()
    // .select() so an update that matched nothing is caught instead of looking saved.
    const { data, error: err } = await supabase.from('notebook_entries').update({ note, updated_at: now }).eq('id', id).select().maybeSingle()
    if (err) return { error: err.message || 'Could not save note' }
    if (!data) {
      if (await signedOut()) return { error: SIGNED_OUT }
      return { error: 'This note was deleted elsewhere.', gone: true }
    }
    mutatedRef.current = true
    setEntries(e => e.map(x => x.id === id ? data : x))
    return {}
  }

  async function saveAsNew(oldId: string, note: string): Promise<string | null> {
    const { data, error: err } = await supabase.from('notebook_entries').insert({ user_id: userId, note }).select().single()
    if (err || !data) return err?.message || 'Could not save note'
    mutatedRef.current = true
    setEntries(e => [data, ...e.filter(x => x.id !== oldId)])
    return null
  }

  function discard(id: string) {
    mutatedRef.current = true
    setEntries(e => e.filter(x => x.id !== id))
  }

  async function deleteNote(id: string): Promise<string | null> {
    if (!window.confirm('Delete this note? This can’t be undone.')) return null
    const { data, error: err } = await supabase.from('notebook_entries').delete().eq('id', id).select('id')
    if (err) return err.message || 'Could not delete note'
    // 0 rows: signed out (nothing was deleted) or already deleted elsewhere (fine).
    if ((data ?? []).length === 0 && await signedOut()) return "You've been signed out. Sign in again, then retry."
    mutatedRef.current = true
    setEntries(e => e.filter(x => x.id !== id))
    return null
  }

  const dayLabel = viewingToday ? `Today — ${fmtDayKey(day)}` : fmtDayKey(day)
  return (
    <div id="notebook" className="rounded-xl p-5 space-y-4 scroll-mt-4" style={cardStyle}>
      <div className="flex items-center gap-2">
        <NotebookPen size={14} style={{ color: 'var(--text-muted)' }} />
        <p className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Notebook</p>
      </div>

      <div>
        <textarea
          value={draft}
          onChange={e => { setDraft(e.target.value); setSavedToToday(false) }}
          onKeyDown={handleComposerKeyDown}
          rows={2}
          aria-label="New note"
          placeholder="Jot a quick note…"
          className="w-full px-3 py-2 text-sm resize-none"
          style={inputStyle}
        />
        <div className="flex flex-wrap items-center justify-end gap-3 mt-2">
          <span className="text-xs mr-auto" style={{ color: 'var(--text-muted)' }}>
            {touch ? 'Tap Add Note to save' : 'Enter to save · Shift+Enter for a new line'}
            {!viewingToday && ' · new notes are saved under today'}
          </span>
          {error && <span className="text-xs" style={{ color: 'var(--red)' }}>{error}</span>}
          {savedToToday && !viewingToday && (
            <button onClick={() => { setSavedToToday(false); onSelectDay(today) }} className="text-xs underline" style={{ color: 'var(--accent)' }}>
              Saved under today — show it
            </button>
          )}
          <button onClick={addNote} disabled={adding || !draft.trim()}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--accent)', color: '#000' }}>
            <Send size={13} /> {adding ? 'Saving...' : 'Add Note'}
          </button>
        </div>
      </div>

      <div>
        <h3 className="text-xs uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>{dayLabel}</h3>
        {children}
        {dayEntries.length === 0 ? (
          // After a failed load the list isn't really empty — the banner above says why.
          !loadError && (
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              {viewingToday
                ? 'No notes yet today — jot anything during the session: a level you\u2019re watching, how you\u2019re feeling, a reminder for tomorrow.'
                : 'No notes on this day.'}
            </p>
          )
        ) : (
          <div className="space-y-1.5">
            {dayEntries.map(entry => (
              <NoteRow key={entry.id} entry={entry} onSave={saveNote} onDelete={deleteNote}
                onSaveAsNew={saveAsNew} onDiscard={discard} onDirty={onDirty} />
            ))}
          </div>
        )}
      </div>

      {otherDays.length > 0 && (
        <div>
          <p className="text-xs mb-2" style={{ color: 'var(--text-muted)' }}>Other days with notes</p>
          <div className="flex flex-wrap gap-1.5">
            {otherDays.map(d => (
              <button key={d} onClick={() => onSelectDay(d)} className="px-2 py-1 rounded-md text-xs hover:opacity-80"
                style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                {d === today ? 'Today' : fmtDayKey(d)} · {groups.get(d)!.length}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
