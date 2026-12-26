import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { sessionUser } from '@/lib/supabase/sessionUser'
import { keyProblem, seal, sealingKey, tryKey } from '@/lib/aiKey'

// Saves the signed-in person's own Claude key for the AI coach, once Claude says it works.
// It's sealed before it's stored and never sent back; `said` is a reason to show as it is.
// (Removing one needs nothing from the server: Settings deletes the row itself.)
export async function POST(request: Request) {
  const supabase = await createClient()
  const user = await sessionUser(supabase)
  if (!user) return NextResponse.json({ error: 'not_signed_in' }, { status: 401 })
  const secret = sealingKey()
  if (!secret) return NextResponse.json({ error: 'not_ready' }, { status: 503 })

  const body = await request.json().catch(() => null) as { key?: unknown } | null
  const key = typeof body?.key === 'string' ? body.key.trim() : ''
  const wrong = keyProblem(key)
  if (wrong) return NextResponse.json({ error: 'bad_key', said: wrong }, { status: 400 })
  const problem = await tryKey(key)
  if (problem) return NextResponse.json(problem, { status: problem.error === 'invalid_key' || problem.error === 'turned_down' ? 400 : 502 })

  const row = { last4: key.slice(-4), saved_at: new Date().toISOString() }
  const { error } = await supabase.from('ai_keys').upsert({ person_id: user.id, sealed: seal(key, user.id, secret), ...row })
  if (error) return NextResponse.json({ error: 'save_failed' }, { status: 500 })
  return NextResponse.json({ last4: row.last4, savedAt: row.saved_at })
}
