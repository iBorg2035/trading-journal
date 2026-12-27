import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { signInProblem } from '@/lib/signIn'

// Where Google and the sign-in emails come back to: with a code to swap for a session, or with
// what went wrong.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  const failed = (from: Parameters<typeof signInProblem>[0]) => {
    console.error('sign-in failed:', JSON.stringify(from))
    return NextResponse.redirect(`${origin}/login?error=${signInProblem(from)}`)
  }

  if (code) {
    const response = NextResponse.redirect(`${origin}/dashboard`)

    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          getAll() { return request.cookies.getAll() },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value, options }) =>
              response.cookies.set(name, value, options)
            )
          },
        },
      }
    )

    const { error } = await supabase.auth.exchangeCodeForSession(code)
    return error ? failed({ code: error.code, message: error.message }) : response
  }

  const [error, errorCode, message] = ['error', 'error_code', 'error_description'].map(k => searchParams.get(k))
  return error || errorCode || message ? failed({ error, code: errorCode, message }) : NextResponse.redirect(`${origin}/login`)
}
