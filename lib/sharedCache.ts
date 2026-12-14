// A one-entry, in-memory cache shared by every request a server instance handles —
// for data that is the same for every signed-in user and changes only a few times a
// day (the market calendar, the market-data capture log). Each page view used to
// re-read those tables, adding five queries to the burst every page fires.
//
// The arguments are only used to load: the result is shared whatever they are, so
// never wrap anything user-specific. Loads that fail (or that `keep` rejects, e.g. a
// fallback after a read error) are not kept, so the next request tries again.
export function sharedCache<A extends unknown[], T>(
  ttlMs: number,
  load: (...args: A) => Promise<T>,
  keep: (value: T) => boolean = () => true,
  now: () => number = Date.now,
): (...args: A) => Promise<T> {
  let entry: { at: number; value: Promise<T> } | null = null
  return (...args: A) => {
    const t = now()
    if (entry && t - entry.at < ttlMs) return entry.value
    const mine = { at: t, value: load(...args) }
    entry = mine
    const drop = () => { if (entry === mine) entry = null }
    mine.value.then(v => { if (!keep(v)) drop() }, drop)
    return mine.value
  }
}
