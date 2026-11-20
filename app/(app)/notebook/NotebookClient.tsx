'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Trash2, Pencil, Send } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { NotebookEntry } from '@/lib/types'
import { noteTradingDay, fmtNoteTime, fmtDayKey } from '@/lib/notebook'
import { useLeaveGuard } from '@/lib/useLeaveGuard'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }

// Enter while an IME (Japanese/Chinese/Korean) is composing confirms the word, not
// the note. keyCode 229 covers Safari, which reports isComposing late.
const isComposing = (e: React.KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229

// Phones/tablets have no Shift+Enter, so there Enter adds a line and the button saves.
const isTouch = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches

function NoteRow({ entry, onSave, onDelete, onDirty }: {
  entry: NotebookEntry
  onSave: (id: string, note: string) => Promise<string | null>
  onDelete: (id: string) => Promise<string | null>
  onDirty: (id: string, dirty: boolean) => void
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(entry.note)
  const [saving, setSaving] = useState(false)
  // Errors show on the note they belong to, not up by the composer.
  const [error, setError] = useState('')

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

  async function save() {
    const trimmed = text.trim()
    if (!trimmed || trimmed === entry.note) { setEditing(false); return }
    setSaving(true)
    const err = await onSave(entry.id, trimmed)
    setSaving(false)
    // On failure the editor stays open with the text, so nothing typed is lost.
    if (err) setError(err)
    else { setError(''); setEditing(false) }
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
        <textarea value={text} onChange={e => setText(e.target.value)} rows={Math.min(8, Math.max(2, text.split('\n').length))}
          autoFocus aria-label="Edit note" className="w-full px-2 py-1.5 text-sm resize-none" style={inputStyle} />
        <div className="flex items-center justify-end gap-2">
          {error && <span className="text-xs mr-auto" style={{ color: 'var(--red)' }}>{error}</span>}
          {/* Disabled mid-save: closing the editor then would drop the text if the save fails. */}
          <button onClick={() => setEditing(false)} disabled={saving} className="px-3 py-1 rounded-lg text-xs disabled:opacity-50" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>Cancel</button>
          <button onClick={save} disabled={saving || !text.trim()} className="px-3 py-1 rounded-lg text-xs font-semibold disabled:opacity-50" style={{ background: 'var(--green)', color: '#000' }}>
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="group rounded-lg px-3 py-2.5" style={{ background: 'var(--bg)' }}>
      <div className="flex items-start gap-3">
        <span className="text-xs tabular-nums shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>{fmtNoteTime(entry.created_at)}</span>
        <p className="text-sm flex-1 whitespace-pre-wrap break-words min-w-0">{entry.note}{edited && <span className="ml-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>(edited)</span>}</p>
        {/* Always visible below lg (touch screens have no hover); on desktop they
            appear on hover or when a button has keyboard focus. */}
        <div className="flex items-center gap-1 shrink-0 transition-opacity lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
          <button onClick={startEdit} title="Edit" aria-label="Edit note" className="p-1" style={{ color: 'var(--text-muted)' }}><Pencil size={13} /></button>
          <button onClick={remove} title="Delete" aria-label="Delete note" className="p-1" style={{ color: 'var(--text-muted)' }}><Trash2 size={13} /></button>
        </div>
      </div>
      {error && <p className="text-xs mt-1" style={{ color: 'var(--red)' }}>{error}</p>}
    </div>
  )
}

export default function NotebookClient({ userId, initialEntries, today, loadError = false }: {
  userId: string
  initialEntries: NotebookEntry[]
  today: string // current ET trading day, from the server (same on both renders)
  loadError?: boolean
}) {
  const supabase = createClient()
  const [entries, setEntries] = useState(initialEntries)
  const [draft, setDraft] = useState('')
  const [adding, setAdding] = useState(false)
  // A ref, not just state: two Enters in the same tick both see adding=false.
  const addingRef = useRef(false)
  const [error, setError] = useState('')
  const [dirtyEdits, setDirtyEdits] = useState<Set<string>>(() => new Set())

  const onDirty = useCallback((id: string, dirty: boolean) => {
    setDirtyEdits(prev => {
      if (prev.has(id) === dirty) return prev
      const next = new Set(prev)
      if (dirty) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  useLeaveGuard(draft.trim() !== '' || dirtyEdits.size > 0, 'You have an unsaved note. Leave without saving?')

  // Grouped by ET trading day (18:00 rollover), like the Journal and Calendar.
  const groups = useMemo(() => {
    const map = new Map<string, NotebookEntry[]>()
    for (const e of entries) {
      const key = noteTradingDay(e.created_at)
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(e)
    }
    return Array.from(map.entries())
  }, [entries])

  async function addNote() {
    const note = draft.trim()
    if (!note || addingRef.current) return
    addingRef.current = true
    setAdding(true)
    setError('')
    // Clear right away so typing can continue during the save; put the text back
    // on failure unless something new has been typed since.
    setDraft('')
    const { data, error: err } = await supabase.from('notebook_entries').insert({ user_id: userId, note }).select().single()
    addingRef.current = false
    setAdding(false)
    if (err || !data) {
      setDraft(d => (d.trim() === '' ? note : d))
      setError(err?.message ?? 'Could not add note')
      return
    }
    setEntries(e => [data, ...e])
  }

  function handleComposerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter' || e.shiftKey || isComposing(e) || isTouch()) return
    e.preventDefault()
    addNote()
  }

  async function saveNote(id: string, note: string): Promise<string | null> {
    const now = new Date().toISOString()
    // .select() so an update that matched nothing (deleted on another device) is caught,
    // instead of looking saved and vanishing on refresh.
    const { data, error: err } = await supabase.from('notebook_entries').update({ note, updated_at: now }).eq('id', id).select().maybeSingle()
    if (err) return err.message
    if (!data) {
      setEntries(e => e.filter(x => x.id !== id))
      return 'This note no longer exists — it was deleted elsewhere.'
    }
    setEntries(e => e.map(x => x.id === id ? data : x))
    return null
  }

  async function deleteNote(id: string): Promise<string | null> {
    if (!window.confirm('Delete this note? This can’t be undone.')) return null
    const { error: err } = await supabase.from('notebook_entries').delete().eq('id', id)
    if (err) return err.message
    setEntries(e => e.filter(x => x.id !== id))
    return null
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="rounded-xl p-5" style={cardStyle}>
        <textarea
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={handleComposerKeyDown}
          rows={2}
          aria-label="New note"
          placeholder="Jot a quick note — Enter to save, Shift+Enter for a new line"
          className="w-full px-3 py-2 text-sm resize-none"
          style={inputStyle}
        />
        <div className="flex items-center justify-end gap-3 mt-2">
          {error && <span className="text-xs" style={{ color: 'var(--red)' }}>{error}</span>}
          <button onClick={addNote} disabled={adding || !draft.trim()}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--green)', color: '#000' }}>
            <Send size={13} /> {adding ? 'Saving...' : 'Add Note'}
          </button>
        </div>
      </div>

      {groups.length === 0 ? (
        // After a failed load the list isn't really empty — the banner above says why.
        !loadError && <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No notes yet — jot anything during the session: a level you&apos;re watching, how you&apos;re feeling, a reminder for tomorrow.</p>
      ) : (
        groups.map(([day, dayEntries]) => (
          <div key={day}>
            <h3 className="text-xs uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>{day === today ? `Today — ${fmtDayKey(day)}` : fmtDayKey(day)}</h3>
            <div className="space-y-1.5">
              {dayEntries.map(entry => (
                <NoteRow key={entry.id} entry={entry} onSave={saveNote} onDelete={deleteNote} onDirty={onDirty} />
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  )
}
