// Shown in the page area (inside (app)/layout, so the sidebar and alerts stay) while
// a page's server queries run. The layout awaits only the auth check; its sidebar
// accounts and alert banners stream separately, so this appears right after it.
export default function AppLoading() {
  const block = { background: 'var(--bg-card)', border: '1px solid var(--border)' }
  return (
    <div className="flex-1 overflow-y-auto p-4 lg:p-8 space-y-4" aria-busy="true">
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Loading…</p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map(i => <div key={i} className="h-20 rounded-xl animate-pulse" style={block} />)}
      </div>
      <div className="h-64 rounded-xl animate-pulse" style={block} />
    </div>
  )
}
