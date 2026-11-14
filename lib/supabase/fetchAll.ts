import type { PostgrestError } from '@supabase/supabase-js'

const PAGE = 1000

// Hosted Supabase/PostgREST returns at most 1,000 rows per request no matter what
// .limit(n) asks for — a .limit(5000) silently stops at 1,000. Page with .range()
// until a short page comes back or `max` rows are in hand. Works with the server
// and browser clients alike: `build(from, to)` returns the query with
// .range(from, to) applied.
//
// Paging is only correct over a deterministic total order, so the caller's query
// MUST end with a unique tiebreaker (e.g. .order('id')) — otherwise rows that tie
// on the sort key can repeat or vanish between pages.
export async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: PostgrestError | null }>,
  max: number,
): Promise<{ data: T[]; error: PostgrestError | null }> {
  const out: T[] = []
  while (out.length < max) {
    const from = out.length
    const to = Math.min(from + PAGE, max) - 1
    const { data, error } = await build(from, to)
    if (error) return { data: out, error }
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < to - from + 1) break
  }
  return { data: out, error: null }
}
