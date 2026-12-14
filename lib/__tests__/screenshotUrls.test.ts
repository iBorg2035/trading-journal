import { describe, it, expect } from 'vitest'
import { signedUrlCache } from '../screenshotUrls'

function fakeSigner() {
  const signed: string[] = []
  const sign = async (path: string) => { signed.push(path); return `${path}?v${signed.length}` }
  return { sign, signed }
}

describe('signedUrlCache', () => {
  it('signs each file once, however many thumbnails ask', async () => {
    const { sign, signed } = fakeSigner()
    const get = signedUrlCache(sign, 1000)
    expect(await Promise.all([get('a.png'), get('a.png'), get('b.png')])).toEqual(['a.png?v1', 'a.png?v1', 'b.png?v2'])
    expect(await get('a.png')).toBe('a.png?v1')
    expect(signed).toEqual(['a.png', 'b.png'])
  })

  it('signs again once the reuse window has passed', async () => {
    let t = 0
    const { sign } = fakeSigner()
    const get = signedUrlCache(sign, 1000, () => t)
    expect(await get('a.png')).toBe('a.png?v1')
    t = 1000
    expect(await get('a.png')).toBe('a.png?v2')
  })

  it('re-signs a link that failed to load once, even when several thumbnails report it', async () => {
    const { sign, signed } = fakeSigner()
    const get = signedUrlCache(sign, 60_000)
    const first = (await get('a.png'))!
    expect(await Promise.all([get('a.png', first), get('a.png', first)])).toEqual(['a.png?v2', 'a.png?v2'])
    expect(await get('a.png', first)).toBe('a.png?v2') // a late report of the old link
    expect(signed).toEqual(['a.png', 'a.png'])
  })

  it("doesn't keep a failed signing", async () => {
    let n = 0
    const get = signedUrlCache(async (path: string) => {
      n++
      if (n === 1) return null
      if (n === 2) throw new Error('offline')
      return `${path}?v${n}`
    }, 60_000)
    expect(await get('a.png')).toBeNull()
    expect(await get('a.png')).toBeNull()
    expect(await get('a.png')).toBe('a.png?v3')
    expect(await get('a.png')).toBe('a.png?v3')
  })
})
