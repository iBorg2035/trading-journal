import { afterEach, describe, expect, it, vi } from 'vitest'
import { atMost } from '../supabase/atMost'

describe('atMost', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('never has more going at once, answers every request, and frees the place of a failed one', async () => {
    const started: string[] = []
    const end = new Map<string, (fail?: boolean) => void>()
    vi.stubGlobal('fetch', (url: string) => new Promise((ok, no) => {
      started.push(url)
      end.set(url, fail => (fail ? no(new Error(`${url} failed`)) : ok(`${url} answered`)))
    }))
    const settle = () => new Promise(r => setTimeout(r))
    const get = atMost(3)
    const all = Promise.allSettled(['a', 'b', 'c', 'd', 'e', 'f'].map(x => get(x)))

    await settle()
    expect(started).toEqual(['a', 'b', 'c'])
    end.get('b')!()
    await settle()
    expect(started).toEqual(['a', 'b', 'c', 'd']) // in the order they were asked
    end.get('a')!(true)
    await settle()
    expect(started).toEqual(['a', 'b', 'c', 'd', 'e'])
    for (const x of ['c', 'd', 'e']) end.get(x)!()
    await settle()
    end.get('f')!()
    expect((await all).map(r => (r.status === 'fulfilled' ? r.value : r.reason.message)))
      .toEqual(['a failed', 'b answered', 'c answered', 'd answered', 'e answered', 'f answered'])

    // All the places are free again, not more and not fewer.
    started.length = 0
    void ['g', 'h', 'i', 'j'].map(x => get(x))
    await settle()
    expect(started).toEqual(['g', 'h', 'i'])
  })
})
