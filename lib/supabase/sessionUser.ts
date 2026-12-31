import type { JWK, SupabaseClient } from '@supabase/supabase-js'

export interface SessionUser {
  id: string
  email: string | null
}

// The project's public signing keys as they were when the site was built (next.config.ts).
const builtIn = JSON.parse(process.env.SUPABASE_SIGNING_KEYS || '[]') as JWK[]

// The signed-in user, checked without a round trip to Supabase Auth.
//
// getClaims() verifies the access token's signature locally against the project's
// public signing key (the project signs with ES256). A key that isn't built in is
// fetched by auth-js once and shared across requests for 10 minutes. An expired token is
// refreshed first, as before. getUser() asked the Auth server on every call instead —
// about 7 calls per page view (proxy + layout, and again for every prefetch) — which
// flooded the small Supabase instance, and an Auth timeout sent a signed-in user to the
// login page.
//
// Trade-off: a session revoked elsewhere (signed out on another device) keeps working
// here until its access token expires (1 hour by default).
//
// If the local check can't run (the key fetch failed, an unexpected token), this
// falls back to asking the Auth server, exactly as before.
export async function sessionUser(supabase: SupabaseClient): Promise<SessionUser | null> {
  try {
    const { data, error } = await supabase.auth.getClaims(undefined, { jwks: { keys: builtIn } })
    const claims = data?.claims
    if (claims?.sub) return { id: claims.sub, email: typeof claims.email === 'string' ? claims.email : null }
    if (!error) return null // no session
  } catch {
    // fall through to the Auth server
  }
  const { data: { user } } = await supabase.auth.getUser()
  return user ? { id: user.id, email: user.email ?? null } : null
}
