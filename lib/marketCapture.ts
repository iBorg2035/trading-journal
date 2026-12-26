// How the evening price capture (Supabase function capture-market-data) is doing, for the
// banner in components/MarketDataAlert: its newest run that worked and its newest that failed.

import type { SupabaseClient } from '@supabase/supabase-js'
import { sharedCache } from './sharedCache'

export interface RunNote { ran_at: string; detail: string | null }
export interface MarketCapture { ok: RunNote | null; failed: RunNote | null }

// Only used when open_page isn't available (lib/session). The log is the same for every
// signed-in user and gets one row a weekday, so the result is shared by every request this
// server instance handles for 10 minutes (lib/sharedCache). Null: it couldn't be read.
export const loadMarketCapture = sharedCache(10 * 60_000, async (supabase: SupabaseClient): Promise<MarketCapture | null> => {
  const newest = (statuses: string[]) => supabase.from('market_capture_log').select('ran_at, detail')
    .in('status', statuses).order('ran_at', { ascending: false }).limit(1)
  const [ok, failed] = await Promise.all([newest(['ok', 'partial']), newest(['error'])])
  return ok.error || failed.error ? null : { ok: ok.data[0] ?? null, failed: failed.data[0] ?? null }
}, c => c !== null)
