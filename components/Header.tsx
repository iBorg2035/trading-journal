'use client'

import { Download, Upload, FileText, Plus } from 'lucide-react'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import TradeModal from './TradeModal'

interface Props {
  title: string
}

export default function Header({ title }: Props) {
  const [showModal, setShowModal] = useState(false)
  const router = useRouter()

  return (
    <>
      <header className="flex items-center justify-between px-8 py-4 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
        <h1 className="text-xl font-semibold">{title}</h1>
        <div className="flex items-center gap-2">
          <button disabled title="Coming soon" className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm transition-opacity disabled:opacity-40 cursor-not-allowed" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            <Upload size={14} />
            Import
          </button>
          <button disabled title="Coming soon" className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm transition-opacity disabled:opacity-40 cursor-not-allowed" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            <Download size={14} />
            Export
          </button>
          <button disabled title="Coming soon" className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm transition-opacity disabled:opacity-40 cursor-not-allowed" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            <FileText size={14} />
            Report
          </button>
          <button
            onClick={() => setShowModal(true)}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-opacity hover:opacity-90"
            style={{ background: 'var(--green)', color: '#000' }}
          >
            <Plus size={14} />
            Add Trade
          </button>
        </div>
      </header>
      {showModal && <TradeModal onClose={() => setShowModal(false)} onSaved={() => router.refresh()} />}
    </>
  )
}
