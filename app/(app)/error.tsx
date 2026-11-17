'use client' // Error boundaries must be Client Components

import { useEffect } from 'react'

// Route-group error boundary: renders inside (app)/layout, so the sidebar and alerts
// stay put and only the page area shows the failure. Without it an uncaught render
// error blanked the whole screen.
export default function AppError({ error, unstable_retry }: {
  error: Error & { digest?: string }
  unstable_retry: () => void
}) {
  useEffect(() => { console.error(error) }, [error])

  return (
    <div className="flex-1 overflow-y-auto p-4 lg:p-8">
      <div role="alert" className="max-w-lg rounded-xl p-6 space-y-3" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <h2 className="text-lg font-semibold">Something went wrong</h2>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          This page failed to load. Your data is very likely fine — try again, or pick another page from the sidebar.
        </p>
        {error.digest && (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Error reference: <code>{error.digest}</code></p>
        )}
        {/* unstable_retry (not reset): this Next version's docs recommend it — it
            re-fetches the server component data, where most of these errors come from;
            reset() would only re-render the same failed payload. */}
        <button onClick={() => unstable_retry()} className="px-4 py-2 rounded-lg text-sm font-semibold" style={{ background: 'var(--green)', color: '#000' }}>
          Try again
        </button>
      </div>
    </div>
  )
}
