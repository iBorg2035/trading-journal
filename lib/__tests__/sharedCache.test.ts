import { describe, it, expect } from 'vitest'
import { sharedCache } from '../sharedCache'

describe('sharedCache', () => {
  it('shares one load until the TTL passes, then loads again', async () => {
    let t = 0
    let loads = 0
    const get = sharedCache(1000, async (x: number) => { loads++; return x * 10 }, undefined, () => t)
    expect(await get(1)).toBe(10)
    expect(await get(5)).toBe(10) // the arguments only feed a load; the result is shared
    t = 999
    expect(await get(1)).toBe(10)
    expect(loads).toBe(1)
    t = 1000
    expect(await get(2)).toBe(20)
    expect(loads).toBe(2)
  })

  it('folds concurrent calls into one load', async () => {
    let loads = 0
    const get = sharedCache(1000, () => { loads++; return new Promise<string>(r => setTimeout(() => r('v'), 5)) })
    expect(await Promise.all([get(), get(), get()])).toEqual(['v', 'v', 'v'])
    expect(loads).toBe(1)
  })

  it("doesn't keep a failed load or a value keep() rejects", async () => {
    let n = 0
    const get = sharedCache(60_000, async () => {
      n++
      if (n === 1) throw new Error('down')
      return n
    }, v => v !== 2)
    await expect(get()).rejects.toThrow('down')
    expect(await get()).toBe(2) // retried after the failure; 2 isn't kept…
    expect(await get()).toBe(3) // …so this loads again
    expect(await get()).toBe(3) // and 3 is kept
  })
})
