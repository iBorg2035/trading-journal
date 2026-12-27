'use client'

import { useState } from 'react'
import { Palette } from 'lucide-react'
import { THEMES, type ThemeId } from '@/lib/themes'

const cardStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
const muted = { color: 'var(--text-muted)' }

// The color theme. Picking one recolors the page at once, so they're easy to compare;
// each option is drawn in its own colors (data-swatch, app/globals.css).
export default function ThemeSettings({ initial }: { initial: ThemeId }) {
  const [theme, setTheme] = useState(initial)
  const [failed, setFailed] = useState(false)

  async function pick(id: ThemeId) {
    setTheme(id)
    document.querySelector('[data-theme]')?.setAttribute('data-theme', id)
    const res = await fetch('/api/theme', { method: 'POST', body: JSON.stringify({ theme: id }) }).catch(() => null)
    setFailed(!res?.ok || res.redirected)
  }

  return (
    <fieldset className="rounded-xl p-6 mb-6" style={cardStyle}>
      <legend className="sr-only">Colors</legend>
      <h3 className="font-semibold mb-1 flex items-center gap-2"><Palette size={16} style={{ color: 'var(--accent)' }} /> Colors</h3>
      <p className="text-xs mb-4" style={muted}>
        Click one to try it on the whole site. Profits stay green and losses red in all of them. Each device keeps its own choice.
      </p>
      <div className="grid sm:grid-cols-2 gap-3">
        {THEMES.map(t => (
          <label key={t.id} data-swatch={t.id} className="flex items-center gap-3 rounded-lg p-3 cursor-pointer has-[:focus-visible]:outline-2"
            style={{ background: 'var(--bg)', color: 'var(--text)', border: `1px solid ${theme === t.id ? 'var(--accent)' : 'var(--border)'}`, outlineColor: 'var(--accent)' }}>
            <input type="radio" name="theme" value={t.id} checked={theme === t.id} onChange={() => pick(t.id)}
              className="shrink-0" style={{ accentColor: 'var(--accent)' }} />
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-semibold">{t.name}</span>
              <span className="block text-xs" style={muted}>{t.about}</span>
            </span>
            <span className="flex gap-1 shrink-0" aria-hidden>
              {['--accent', '--green', '--red'].map(c => <span key={c} className="w-3 h-3 rounded-full" style={{ background: `var(${c})` }} />)}
            </span>
          </label>
        ))}
      </div>
      {failed && <p role="alert" className="text-xs mt-3" style={{ color: 'var(--red)' }}>Couldn&apos;t save that choice, so it lasts until you reload. Try again.</p>}
    </fieldset>
  )
}
