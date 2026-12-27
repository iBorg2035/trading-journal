import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { sessionUser } from './lib/supabase/sessionUser'

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // Verified locally (lib/supabase/sessionUser) — no Auth round trip per request.
  const user = await sessionUser(supabase)

  const isAuthRoute = request.nextUrl.pathname.startsWith('/login') || request.nextUrl.pathname.startsWith('/auth')

  // Supabase sends people to the site's front page when it doesn't recognise the address they
  // should come back to (Redirect URLs). Finish signing them in from there as well.
  const q = request.nextUrl.searchParams
  if (!user && ['/', '/login'].includes(request.nextUrl.pathname) && (q.has('code') || q.has('error_description'))) {
    return NextResponse.redirect(new URL(`/auth/callback?${q}`, request.url))
  }

  if (request.nextUrl.pathname === '/privacy') return supabaseResponse // open to everyone

  if (!user && !isAuthRoute) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  if (user && isAuthRoute) {
    return NextResponse.redirect(new URL('/dashboard', request.url))
  }

  return supabaseResponse
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
