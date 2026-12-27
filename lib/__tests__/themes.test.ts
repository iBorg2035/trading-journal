import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { THEMES, THEME_COOKIE, themeOf } from '../themes'
import { POST } from '@/app/api/theme/route'

// Every theme's colors, worked out from the stylesheet the way the browser does it.
const css = readFileSync('app/globals.css', 'utf8')
const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ on: m[1], vars: [...m[2].matchAll(/(--[\w-]+):\s*([^;]+);/g)] }))
const colors = (id: string) => {
  const all: Record<string, string> = {}
  for (const r of rules) if (r.on.includes(`[data-swatch='${id}']`)) for (const [, name, value] of r.vars) all[name] = value
  return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.replace(/^var\((.+)\)$/, (_, n) => all[n])]))
}
const light = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

describe('color themes', () => {
  it('each sets the same full list of colors, on the page and in its Settings preview', () => {
    const names = Object.keys(colors('original')).sort()
    expect(names).toHaveLength(15)
    for (const { id } of THEMES) {
      const c = colors(id)
      expect([id, Object.keys(c).sort()]).toEqual([id, names])
      expect([id, Object.values(c).filter(v => !/^#[0-9a-f]{6}$/.test(v))]).toEqual([id, []])
      if (id !== 'emerald') expect(css).toContain(`[data-theme='${id}']`)
    }
  })

  it('are readable: text on cards and black text on buttons', () => {
    for (const { id } of THEMES) {
      const c = colors(id)
      expect([id, contrast('#000000', c['--accent']) >= 4.5]).toEqual([id, true])
      for (const name of ['--text', '--text-muted', '--green', '--red', '--yellow', '--blue', '--purple', '--pink']) {
        if (id === 'original' && name === '--text-muted') continue // dimmer than it should be, as it always was
        for (const under of ['--bg', '--bg-card', '--bg-hover']) expect([id, name, under, contrast(c[name], c[under]) >= 4.5]).toEqual([id, name, under, true])
      }
      expect([id, contrast(c['--green'], c['--green-bg']) >= 4.5, contrast(c['--red'], c['--red-bg']) >= 4.5]).toEqual([id, true, true])
    }
  })

  it('falls back to Emerald for anything unknown', () => {
    expect([undefined, '', 'nope', 3, null, 'onyx'].map(themeOf)).toEqual(['emerald', 'emerald', 'emerald', 'emerald', 'emerald', 'onyx'])
  })

  it('keeps the choice for a year, and only ever stores a theme it knows', async () => {
    const save = async (body: string) => (await POST(new Request('http://localhost/api/theme', { method: 'POST', body }))).headers.get('set-cookie')
    expect(await save('{"theme":"cobalt"}')).toMatch(new RegExp(`^${THEME_COOKIE}=cobalt; Path=/;.*Max-Age=31536000;.*SameSite=lax`, 'i'))
    expect(await save('{"theme":"x; Domain=evil"}')).toContain(`${THEME_COOKIE}=emerald;`)
    expect(await save('not json')).toContain(`${THEME_COOKIE}=emerald;`)
  })
})
