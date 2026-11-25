'use client'

import { useRouter } from 'next/navigation'
import { X } from 'lucide-react'

// Hides a server-rendered banner by remembering what it said (a signature) in a
// cookie; the banner's server component compares and stays hidden until it changes.
export default function DismissAlertButton({ cookie, value }: { cookie: string; value: string }) {
  const router = useRouter()
  return (
    <button type="button" aria-label="Dismiss" title="Dismiss until something changes"
      onClick={() => {
        document.cookie = `${cookie}=${encodeURIComponent(value)}; path=/; max-age=2592000; samesite=lax`
        router.refresh()
      }}
      className="shrink-0 p-1 rounded hover:opacity-80" style={{ color: 'var(--text-muted)' }}>
      <X size={14} />
    </button>
  )
}
