'use client'

import { useEffect } from 'react'

// Pages with unsaved work right now (one entry per mounted, dirty guard), so code
// that leaves without a link — the Sidebar's Sign out — can ask too.
const active = new Map<symbol, string>()

// Call before a programmatic exit (sign-out, router.push). Returns true to proceed.
export function confirmLeaveIfDirty(): boolean {
  const message = active.values().next().value
  return message === undefined || window.confirm(message)
}

// Warn before losing unsaved work while `dirty`:
//  - in-app links (sidebar, header, any <Link>) ask `message` first — beforeunload
//    never fires for client-side navigation. The capture-phase listener on window
//    runs before Next's Link handler; cancelling stops both the handler and the
//    browser's own navigation. New-tab/modified clicks and external links pass.
//  - tab close / reload gets the browser's native "leave site?" prompt.
//  - Sign out asks via confirmLeaveIfDirty().
// Not covered: browser Back / swipe-back (popstate can't be cancelled without
// fighting Next's own history handling), and iOS Safari ignores beforeunload.
export function useLeaveGuard(dirty: boolean, message: string) {
  useEffect(() => {
    if (!dirty) return
    const key = Symbol('leave-guard')
    active.set(key, message)
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return
      const url = new URL(a.href, window.location.href)
      if (url.origin !== window.location.origin) return
      if (url.pathname === window.location.pathname && url.search === window.location.search) return
      if (!window.confirm(message)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('click', onClick, true)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      active.delete(key)
      window.removeEventListener('click', onClick, true)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [dirty, message])
}
