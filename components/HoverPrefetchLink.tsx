'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { ComponentProps } from 'react'

type Props = Omit<ComponentProps<typeof Link>, 'href' | 'prefetch'> & { href: string }

// A link that's prefetched once the pointer (or keyboard focus) reaches it, not when
// it appears on screen.
//
// • Plain <Link> prefetches every link on screen: the sidebar's 16 dynamic routes
//   fired 16 server renders on each page load and queued real navigations behind them.
// • prefetch={false} alone turns hover prefetch off too (App Router), so every click
//   started from nothing.
// • The prefetching guide's HoverPrefetchLink (prefetch={hovered ? null : false})
//   leaves a hovered link in auto-prefetch for good — and Next re-prefetches every
//   such link on screen after each router.refresh() (the app calls it after saves)
//   and navigation, so hovering the whole sidebar once would bring the burst back.
//   router.prefetch() is a one-off instead; a repeat while the result is fresh is a
//   no-op.
export default function HoverPrefetchLink({ href, onMouseEnter, onFocus, ...props }: Props) {
  const router = useRouter()
  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      onMouseEnter={e => { router.prefetch(href); onMouseEnter?.(e) }}
      onFocus={e => { router.prefetch(href); onFocus?.(e) }}
    />
  )
}
