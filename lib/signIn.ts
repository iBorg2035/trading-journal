// What to say when signing in doesn't work. The guest list is kept by the database (check_invite
// in supabase/migrations/20261226000200_sign_ups.sql), so all the site hears is Supabase's own
// error. The sign-in page only gets a short name for it in its address, never the words: anyone
// can make up an address.

export const PROBLEMS = {
  not_invited: 'This journal is by invitation, and that email isn’t on its list. Use the one you were invited with.',
  closed: 'New accounts are switched off here right now. Ask the person who invited you.',
  use_google: 'The sign-in email can’t be sent to that address. Continue with Google instead, using the same address.',
  too_many: 'That’s too many sign-in emails for now. Wait a few minutes, or continue with Google.',
  link_used: 'That sign-in link has expired or was already used. Ask for a new one.',
  other_browser: 'That sign-in was started in another browser. Open the link in the one you asked from, or start again here.',
  cancelled: 'Google didn’t finish signing you in. Try again.',
  google_off: 'Google sign-in isn’t set up for this journal. Use the email link instead.',
  bad_email: 'That doesn’t look like an address that can get email.',
  other: 'Signing in didn’t work. Try again in a minute.',
} as const
export type SignInProblem = keyof typeof PROBLEMS

// `error` is what an address came back with (access_denied); `code` and `message` are Supabase's.
export function signInProblem({ error, code, message }: { error?: string | null; code?: string | null; message?: string | null }): SignInProblem {
  const says = message ?? ''
  if (/database error (saving|creating) new user/i.test(says)) return 'not_invited' // the guest list said no
  if (code === 'signup_disabled' || code === 'otp_disabled' || /signups? not allowed/i.test(says)) return 'closed'
  if (code === 'email_address_not_authorized' || /address .* not authorized/i.test(says)) return 'use_google'
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') return 'too_many'
  if (code === 'otp_expired' || code === 'flow_state_expired') return 'link_used'
  if (code === 'flow_state_not_found' || code === 'bad_code_verifier' || /code verifier/i.test(says)) return 'other_browser'
  if (code === 'provider_disabled' || code === 'oauth_provider_not_supported' || /provider is not enabled/i.test(says)) return 'google_off'
  if (code === 'email_address_invalid' || /validate email|invalid format/i.test(says)) return 'bad_email'
  if (error === 'access_denied') return 'cancelled'
  return 'other'
}

// Supabase's own switch for new accounts ("Allow new users to sign up"), which the guest list
// can't open. Null: couldn't tell.
export async function signUpsOpen(): Promise<boolean | null> {
  try {
    const r = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`,
      { headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! }, cache: 'no-store', signal: AbortSignal.timeout(5000) })
    return r.ok ? !(await r.json()).disable_signup : null
  } catch { return null }
}
