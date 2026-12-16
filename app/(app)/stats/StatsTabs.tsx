'use client'

import { useState } from 'react'
import type { SignalStatus } from '@/lib/marketSignals'
import StatsClient, { Segmented } from './StatsClient'
import FindingsView from './FindingsView'

export type StatsView = 'findings' | 'ranges'

// Stats has two views: the stat hunt's findings and the hourly opening-range stats.
// The view is kept in the URL (?view=ranges) so a link or reload opens the same one;
// history.replaceState updates it without a server round trip.
export default function StatsTabs({ initialView, liveStatus }: { initialView: StatsView; liveStatus: SignalStatus }) {
  const [view, setView] = useState<StatsView>(initialView)
  return (
    <div className="space-y-6">
      <Segmented label="Stats view" value={view}
        onChange={v => { setView(v); window.history.replaceState(null, '', v === 'findings' ? location.pathname : `${location.pathname}?view=ranges`) }}
        options={[{ id: 'findings', label: 'Findings' }, { id: 'ranges', label: 'Opening ranges' }]} />
      {view === 'findings' ? <FindingsView liveStatus={liveStatus} /> : <StatsClient />}
    </div>
  )
}
