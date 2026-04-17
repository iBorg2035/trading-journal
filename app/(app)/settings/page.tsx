import Header from '@/components/Header'
import { createClient } from '@/lib/supabase/server'

export default async function SettingsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  return (
    <>
      <Header title="Settings" />
      <div className="flex-1 overflow-y-auto p-8 max-w-2xl">
        <div className="space-y-6">
          <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <h3 className="font-semibold mb-4">Account</h3>
            <div className="space-y-3">
              <div>
                <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>Email</p>
                <p className="text-sm">{user?.email}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>User ID</p>
                <p className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>{user?.id}</p>
              </div>
            </div>
          </div>

          <div className="rounded-xl p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <h3 className="font-semibold mb-2">About</h3>
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              Trading Journal — track every trade, master your edge.
            </p>
          </div>
        </div>
      </div>
    </>
  )
}
