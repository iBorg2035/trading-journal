import { createClient } from './supabase/client'

// Signed links for journal screenshots: one per file, reused for the browser session.
// The Journal shows a day's screenshots twice (the Screenshots card and the Notebook)
// and signs again to open the full-size view; each of those used to sign the same file
// separately — a storage round trip apiece (1–1.5 s while the page's other requests
// are in flight). Browser only: called from effects and click handlers.
//
// Links last 24 h (day traders keep the tab open all session; 1 h links broke
// thumbnails mid-day) and are handed out again for 12 h, so each has 12 h+ left.

// Why a picture couldn't be uploaded. Someone who has used up their space (picture_room, in the
// sign-ups migration) is refused in words that would mean nothing to them.
export const uploadProblem = (message: string) => /row-level security/i.test(message)
  ? 'Your space for screenshots is full (100 MB). Delete some first.'
  : 'Upload failed, please try again'

type Entry = { at: number; url: Promise<string | null>; value?: string | null }

// `failed`: a link that just failed to load (expired, say) — sign the file again,
// unless the cached link is already a different one (another thumbnail re-signed it).
export function signedUrlCache(
  sign: (path: string) => Promise<string | null>,
  reuseMs: number,
  now: () => number = Date.now,
) {
  const entries = new Map<string, Entry>()
  return (path: string, failed?: string): Promise<string | null> => {
    const hit = entries.get(path)
    if (hit && now() - hit.at < reuseMs && (failed === undefined || hit.value !== failed)) return hit.url
    const entry: Entry = { at: now(), url: sign(path).catch(() => null) }
    entries.set(path, entry)
    void entry.url.then(u => {
      entry.value = u
      if (!u && entries.get(path) === entry) entries.delete(path) // not kept: the next call retries
    })
    return entry.url
  }
}

const EXPIRES_S = 24 * 3600

export const screenshotUrl = signedUrlCache(
  path => createClient().storage.from('journal-screenshots').createSignedUrl(path, EXPIRES_S)
    .then(({ data, error }) => (error || !data?.signedUrl ? null : data.signedUrl)),
  12 * 3600 * 1000,
)
