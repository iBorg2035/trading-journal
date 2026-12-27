'use client'

import { Download, Upload, FileText, Plus } from 'lucide-react'
import { useState } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import Link from 'next/link'
import TradeModal from './TradeModal'
import ExportModal from './ExportModal'
import ImportModal from './ImportModal'
import BacktestImportModal from './BacktestImportModal'
import BacktestModal from './BacktestModal'

interface Props {
  title: string
}

export default function Header({ title }: Props) {
  const [showTrade, setShowTrade] = useState(false)
  const [showExport, setShowExport] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const router = useRouter()
  const pathname = usePathname()

  // Header stays mounted across soft navigations, so an open modal would survive
  // browser Back/Forward and reopen over a different page. Adjust-state-during-render
  // (not an effect) closes them the moment the route changes.
  const [lastPath, setLastPath] = useState(pathname)
  if (pathname !== lastPath) {
    setLastPath(pathname)
    setShowTrade(false)
    setShowExport(false)
    setShowImport(false)
  }

  const btnStyle = { background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-muted)' }
  // Export is one shared modal everywhere, but its default selection should match
  // where it was opened from — exporting off the Backtest page and getting only
  // Trades+Journal (backtest unchecked) because that's the global default is exactly
  // the confusion this caused. Same modal, context-aware starting point.
  const onBacktestPage = pathname.startsWith('/backtest')

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 lg:px-8 py-4 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
        <h1 className="text-xl font-semibold">{title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => setShowImport(true)} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm transition-opacity hover:opacity-80" style={btnStyle}>
            <Upload size={14} />
            {onBacktestPage ? 'Import Backtest' : 'Import'}
          </button>
          <button onClick={() => setShowExport(true)} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm transition-opacity hover:opacity-80" style={btnStyle}>
            <Download size={14} />
            Export
          </button>
          <Link href="/review" className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm transition-opacity hover:opacity-80" style={btnStyle}>
            <FileText size={14} />
            Review
          </Link>
          <button
            onClick={() => setShowTrade(true)}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-opacity hover:opacity-90"
            style={{ background: 'var(--accent)', color: '#000' }}
          >
            <Plus size={14} />
            {onBacktestPage ? 'Add Backtest' : 'Add Trade'}
          </button>
        </div>
      </header>
      {/* On the Backtest page these open the BACKTEST versions — a replay trade must
          never be able to land in the live trades table (and a prop account's risk). */}
      {showTrade && (onBacktestPage
        ? <BacktestModal onClose={() => setShowTrade(false)} onSaved={() => router.refresh()} />
        : <TradeModal onClose={() => setShowTrade(false)} onSaved={() => router.refresh()} />)}
      {showExport && (
        <ExportModal
          onClose={() => setShowExport(false)}
          initialIncludeTrades={!onBacktestPage}
          initialIncludeJournal={!onBacktestPage}
          initialIncludeBacktest={onBacktestPage}
        />
      )}
      {showImport && (onBacktestPage
        ? <BacktestImportModal onClose={() => setShowImport(false)} />
        : <ImportModal onClose={() => setShowImport(false)} />)}
    </>
  )
}
