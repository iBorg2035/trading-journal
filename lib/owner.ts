// The owner is whoever runs this journal (app_owner, supabase/migrations/20261226000200_sign_ups.sql).
// Market prices, and everything worked out from them, are only theirs: everyone else has a
// journal of their own without those pages. The database refuses other people too, but some of
// these results are shared between requests (lib/sharedCache, the trade plan's kept copy), so
// this has to be asked before one of them is read or filled.

import { unstable_cache } from 'next/cache'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

// Null: it couldn't be read.
export async function readOwner(supabase: SupabaseClient): Promise<boolean | null> {
  const { data, error } = await supabase.rpc('is_owner', {}, { get: true })
  return error ? null : data === true
}

// Kept in Vercel's data cache, because the owner never changes: a server that has just started
// reads it there in milliseconds, where a database connection that has gone quiet takes over
// half a second. After a day it's asked again, in the background. No answer isn't kept.
const kept = (supabase: SupabaseClient, userId: string): Promise<boolean | null> => unstable_cache(async () => {
  const owner = await readOwner(supabase)
  if (owner === null) throw new Error('the database didn’t answer')
  return owner
}, ['owner', userId], { revalidate: 24 * 3600 })().catch(() => null)

// For the server routes: null for the owner, or the answer to send back. The Dashboard's cards
// ask every minute, so each server also remembers a yes itself.
const known = new Set<string>()
export async function ownerOnly(supabase: SupabaseClient, userId: string): Promise<NextResponse | null> {
  if (known.has(userId)) return null
  const owner = await kept(supabase, userId)
  if (owner === null) return NextResponse.json({ error: 'the database didn’t answer' }, { status: 503 })
  if (!owner) return NextResponse.json({ error: 'only for the owner of this journal' }, { status: 403 })
  known.add(userId)
  return null
}
