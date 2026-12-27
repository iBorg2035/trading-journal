'use client' // Error boundaries must be Client Components

import './globals.css'

// Last-resort fallback for errors in the root layout itself (the (app) error
// boundary can't catch those). Replaces the root layout, so it brings its own
// <html>/<body> and stylesheet.
export default function GlobalError({ error, retry }: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return (
    <html lang="en" className="h-full">
      <body className="h-full">
        <title>Trading Journal — error</title>
        <div role="alert" className="p-8 space-y-3 max-w-lg">
          <h2 className="text-lg font-semibold">Something went wrong</h2>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>The app failed to load. Your data is very likely fine — try again.</p>
          {error.digest && (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Error reference: <code>{error.digest}</code></p>
          )}
          <button onClick={() => retry()} className="px-4 py-2 rounded-lg text-sm font-semibold" style={{ background: 'var(--accent)', color: '#000' }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  )
}
