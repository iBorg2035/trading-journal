import type { Bar } from '@/supabase/functions/market-signals/signal'

// MNQ 1-minute bars from Yahoo (about 10 minutes behind), for the Dashboard's live cards.
// Yahoo drops bars from long windows, so ask for one trading day at a time.
const TICKER = 'MNQ=F'

export async function yahooBars(from: number, to: number): Promise<Bar[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(TICKER)}` +
    `?interval=1m&period1=${from}&period2=${to}`
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, cache: 'no-store', signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`Yahoo ${res.status}`)
  const r = (await res.json())?.chart?.result?.[0]
  const ts: number[] = r?.timestamp ?? []
  const q = r?.indicators?.quote?.[0] ?? {}
  const bars = new Map<number, Bar>()
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i]
    if (o == null || h == null || l == null || c == null) continue
    const t = Math.floor(ts[i] / 60) * 60
    if (t < from || t >= to || bars.has(t)) continue
    bars.set(t, [t, o, h, l, c, q.volume?.[i] ?? 0])
  }
  return [...bars.values()].sort((a, b) => a[0] - b[0])
}
