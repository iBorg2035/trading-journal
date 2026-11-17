'use client'

import { useMemo, useState } from 'react'
import { Trash2, Pencil, Send } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { NotebookEntry } from '@/lib/types'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
const isToday = (iso: string) => fmtDay(iso) === fmtDay(new Date().toISOString())

function NoteRow({ entry, onSave, onDelete }: {
  entry: NotebookEntry
  onSave: (id: string, note: string) => Promise<boolean>
  onDelete: (id: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(entry.note)
  const [saving, setSaving] = useState(false)

  function startEdit() {
    setText(entry.note)
    setEditing(true)
  }

  async function save() {
    const trimmed = text.trim()
    if (!trimmed || trimmed === entry.note) { setEditing(false); return }
    setSaving(true)
    const ok = await onSave(entry.id, trimmed)
    setSaving(false)
    if (ok) setEditing(false)
  }

  const edited = entry.updated_at !== entry.created_at

  if (editing) {
    return (
      <div className="rounded-lg px-3 py-2.5 space-y-2" style={{ background: 'var(--bg)' }}>
        <textarea value={text} onChange={e => setText(e.target.value)} rows={Math.min(8, Math.max(2, text.split('\n').length))}
          autoFocus className="w-full px-2 py-1.5 text-sm resize-none" style={inputStyle} />
        <div className="flex items-center justify-end gap-2">
          <button onClick={() => setEditing(false)} className="px-3 py-1 rounded-lg text-xs" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>Cancel</button>
          <button onClick={save} disabled={saving || !text.trim()} className="px-3 py-1 rounded-lg text-xs font-semibold disabled:opacity-50" style={{ background: 'var(--green)', color: '#000' }}>
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex items-start gap-3 group rounded-lg px-3 py-2.5" style={{ background: 'var(--bg)' }}>
      <span className="text-xs tabular-nums shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>{fmtTime(entry.created_at)}</span>
      <p className="text-sm flex-1 whitespace-pre-wrap">{entry.note}{edited && <span className="ml-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>(edited)</span>}</p>
      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
        <button onClick={startEdit} title="Edit" aria-label="Edit note" className="p-1" style={{ color: 'var(--text-muted)' }}><Pencil size={13} /></button>
        <button onClick={() => onDelete(entry.id)} title="Delete" aria-label="Delete note" className="p-1" style={{ color: 'var(--text-muted)' }}><Trash2 size={13} /></button>
      </div>
    </div>
  )
}

export default function NotebookClient({ userId, initialEntries }: { userId: string; initialEntries: NotebookEntry[] }) {
  const supabase = createClient()
  const [entries, setEntries] = useState(initialEntries)
  const [draft, setDraft] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')

  const groups = useMemo(() => {
    const map = new Map<string, NotebookEntry[]>()
    for (const e of entries) {
      const key = fmtDay(e.created_at)
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(e)
    }
    return Array.from(map.entries())
  }, [entries])

  async function addNote() {
    const note = draft.trim()
    if (!note) return
    setAdding(true)
    setError('')
    const { data, error: err } = await supabase.from('notebook_entries').insert({ user_id: userId, note }).select().single()
    setAdding(false)
    if (err || !data) { setError(err?.message ?? 'Could not add note'); return }
    setEntries(e => [data, ...e])
    setDraft('')
  }

  function handleComposerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      addNote()
    }
  }

  async function saveNote(id: string, note: string): Promise<boolean> {
    const now = new Date().toISOString()
    const { error: err } = await supabase.from('notebook_entries').update({ note, updated_at: now }).eq('id', id)
    if (err) { setError(err.message); return false }
    setEntries(e => e.map(x => x.id === id ? { ...x, note, updated_at: now } : x))
    setError('')
    return true
  }

  async function deleteNote(id: string) {
    if (!window.confirm('Delete this note? This can’t be undone.')) return
    const { error: err } = await supabase.from('notebook_entries').delete().eq('id', id)
    if (err) { setError(err.message); return }
    setEntries(e => e.filter(x => x.id !== id))
    setError('')
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="rounded-xl p-5" style={cardStyle}>
        <textarea
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={handleComposerKeyDown}
          rows={2}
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
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No notes yet — jot anything during the session: a level you&apos;re watching, how you&apos;re feeling, a reminder for tomorrow.</p>
      ) : (
        groups.map(([day, dayEntries]) => (
          <div key={day}>
            <h3 className="text-xs uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>{isToday(dayEntries[0].created_at) ? `Today — ${day}` : day}</h3>
            <div className="space-y-1.5">
              {dayEntries.map(entry => (
                <NoteRow key={entry.id} entry={entry} onSave={saveNote} onDelete={deleteNote} />
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  )
}
