// A fetch that has at most `n` requests going at the same time; the rest wait for a free place.
//
// After half a quiet minute the database has no connections left, so every read opens its own.
// Six at once take about as long as one; eight took more than twice as long (timed on the live
// database, 2026-12-30). A read that waits finds a connection ready instead.
export function atMost(n: number): typeof fetch {
  let free = n
  const waiting: (() => void)[] = []
  return async (input, init) => {
    if (free > 0) free--
    else await new Promise<void>(go => waiting.push(go))
    try {
      return await fetch(input, init)
    } finally {
      const next = waiting.shift()
      if (next) next()
      else free++
    }
  }
}
