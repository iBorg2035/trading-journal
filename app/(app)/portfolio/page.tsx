import Header from '@/components/Header'
import { PieChart } from 'lucide-react'

export default function PortfolioPage() {
  return (
    <>
      <Header title="Portfolio" />
      <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
        <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <PieChart size={28} style={{ color: 'var(--green)' }} />
        </div>
        <h2 className="text-xl font-semibold mb-2">Portfolio Overview</h2>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Coming soon — portfolio-level performance tracking.</p>
      </div>
    </>
  )
}
