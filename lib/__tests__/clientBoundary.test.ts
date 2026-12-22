import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'

// A server file (no 'use client') may render a client component, but it can't CALL a
// function exported from a 'use client' file: Next.js throws at request time ("Attempted
// to call isRetired() from the server but isRetired is on the client"), which took down
// Settings for anyone on "All accounts". Shared helpers belong in a neutral lib file.

const ROOT = join(__dirname, '..', '..')
const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  const p = join(dir, n)
  if (n === 'node_modules' || n === '__tests__' || n.startsWith('.')) return []
  return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : []
})
const isClient = (p: string) => /^\s*['"]use client['"]/.test(readFileSync(p, 'utf8'))
function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? join(ROOT, spec.slice(2)) : spec.startsWith('.') ? join(dirname(from), spec) : null
  if (!base) return null
  for (const ext of ['', '.tsx', '.ts', '/index.tsx', '/index.ts']) {
    if (existsSync(base + ext) && statSync(base + ext).isFile()) return base + ext
  }
  return null
}

describe('server/client boundary', () => {
  it('no server file imports a function from a client file', () => {
    const bad: string[] = []
    for (const f of ['app', 'components', 'lib'].flatMap(d => walk(join(ROOT, d)))) {
      if (isClient(f)) continue
      for (const m of readFileSync(f, 'utf8').matchAll(/import\s+(?!type\b)([^;]*?)\s+from\s+['"]([^'"]+)['"]/g)) {
        const target = resolve(f, m[2])
        if (!target || !isClient(target)) continue
        const named = /\{([^}]*)\}/.exec(m[1])?.[1].split(',').map(s => s.trim()).filter(s => s && !s.startsWith('type ')) ?? []
        // Components are capitalised; anything lowercase is a value the server would call.
        for (const n of named) if (/^[a-z]/.test(n)) bad.push(`${relative(ROOT, f)}: ${n} from ${relative(ROOT, target)}`)
      }
    }
    expect(bad).toEqual([])
  })
})
