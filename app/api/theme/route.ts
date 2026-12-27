import { NextResponse } from 'next/server'
import { THEME_COOKIE, themeOf } from '@/lib/themes'

// Keeps the color theme picked in Settings on this device. Set from here and not in the page,
// because Safari drops cookies that a page sets itself after a week.
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { theme?: unknown } | null
  const theme = themeOf(body?.theme)
  const res = NextResponse.json({ theme })
  res.cookies.set(THEME_COOKIE, theme, { path: '/', maxAge: 31536000, sameSite: 'lax', httpOnly: true })
  return res
}
