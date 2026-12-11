'use client'

import { useMemo } from 'react'
import { computeEdgeStats, EDGES } from '@/lib/edges'
import EdgeResults from '@/components/EdgeResults'

// Your own results by edge, and how to build them up: tag each trade with the
// setup it was based on, and this page compares every edge with your untagged trades.
export default function EdgesClient({ trades }: { trades: { edges: string[] | null; net_pnl: number | null }[] }) {
  const edgeStats = useMemo(() => computeEdgeStats(trades), [trades])
  const muted = { color: 'var(--text-muted)' }

  return (
    <div className="space-y-6">
      <EdgeResults stats={edgeStats} />

      <section className="rounded-xl p-6 text-sm space-y-3" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <h3 className="font-semibold">How to test an edge</h3>
        <ol className="list-decimal pl-5 space-y-1" style={muted}>
          <li>When you log or edit a trade, pick the setup it was based on under <span className="font-semibold" style={{ color: 'var(--text)' }}>Edge</span> in the trade form. Leave it blank if there wasn&apos;t one.</li>
          <li>Keep doing it for a few weeks. Each edge then shows its own win rate and P&amp;L above, next to your trades with no edge.</li>
          <li>An edge earns a place in your plan only if it beats &ldquo;No edge&rdquo; over 20 or more trades.</li>
        </ol>
        <p className="text-xs" style={muted}>Edges you can tag: {EDGES.map(e => e.label).join(' · ')}.</p>
      </section>
    </div>
  )
}
