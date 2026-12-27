// Each person's own Claude API key, for the AI coach. It's sealed on this server before it goes
// to the database (ai_keys) and opened here only to make their request: the site never shows it
// again, just its last 4 characters. Sealing needs AI_KEY_SECRET in Vercel (SETUP.md); without it
// the database holds nothing anyone can read.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
import type { SupabaseClient } from '@supabase/supabase-js'

export const COACH_MODEL = 'claude-opus-5-5'

// AI_KEY_SECRET: 32 random bytes in base64 (openssl rand -base64 32). Null: not set, or not that.
export function sealingKey(secret = process.env.AI_KEY_SECRET): Buffer | null {
  const key = Buffer.from(secret?.trim() ?? '', 'base64')
  return key.length === 32 ? key : null
}

// The person's id is sealed in with it, so one person's row is no use under another's name.
export function seal(text: string, userId: string, key: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(userId))
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`
}

// Null when it can't be opened: another secret, another person, or changed on the way.
export function unseal(sealed: string, userId: string, key: Buffer): string | null {
  if (!sealed.startsWith('v1.')) return null
  const all = Buffer.from(sealed.slice(3), 'base64url')
  if (all.length < 29) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, all.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(userId))
    decipher.setAuthTag(all.subarray(12, 28))
    return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString('utf8')
  } catch { return null }
}

// What's wrong with what someone pasted, before asking Claude about it. Null: looks like a key.
export function keyProblem(key: string): string | null {
  if (/^sk-ant-admin/.test(key)) return 'That’s an Admin key, which can’t ask Claude anything. Make a normal API key instead.'
  if (/^sk-ant-oat/.test(key)) return 'That’s a sign-in token for Claude’s own apps. The coach needs an API key.'
  if (/^(sk-(?!ant-)|AIza)/.test(key)) return 'That looks like another company’s key. Only Claude keys work for now; they start with sk-ant-.'
  if (!/^sk-ant-[\w-]{20,400}$/.test(key)) return 'That doesn’t look like a Claude API key. It starts with sk-ant- and has no spaces.'
  return null
}

// Which key pays for this person's question: their own, or the one in Vercel for the owner only.
export type CoachKey = { apiKey: string; own: boolean } | { error: 'no_key' | 'not_configured' | 'key_unreadable' | 'load_failed' }
export async function coachKey(supabase: SupabaseClient, userId: string, isOwner: () => Promise<boolean | null>): Promise<CoachKey> {
  const { data, error } = await supabase.from('ai_keys').select('sealed').eq('person_id', userId).maybeSingle()
  if (error) return { error: 'load_failed' }
  if (data) {
    const key = sealingKey()
    const apiKey = key && unseal(data.sealed, userId, key)
    return apiKey ? { apiKey, own: true } : { error: 'key_unreadable' }
  }
  const owner = await isOwner()
  if (owner === null) return { error: 'load_failed' }
  if (!owner) return { error: 'no_key' }
  return process.env.ANTHROPIC_API_KEY ? { apiKey: process.env.ANTHROPIC_API_KEY, own: false } : { error: 'not_configured' }
}

// Why Claude didn't answer, for the page to put in words. `said` is Claude's own explanation when
// it's about the account behind the key (no credit, a spending limit, no access to the model).
export type ClaudeProblem = { error: 'invalid_key' | 'rate_limited' | 'turned_down' | 'unreachable' | 'api_error' | 'failed'; said?: string; status?: number }
export function claudeProblem(e: unknown): ClaudeProblem {
  if (e instanceof Anthropic.AuthenticationError) return { error: 'invalid_key' }
  if (e instanceof Anthropic.APIConnectionError) return { error: 'unreachable' }
  if (!(e instanceof Anthropic.APIError)) return { error: 'failed' }
  // A spending limit comes back as "too many requests" too, but waiting a minute won't help.
  if (e instanceof Anthropic.RateLimitError && !/spend_limit/.test(e.errorCode ?? '')) return { error: 'rate_limited' }
  if ((e.status ?? 500) < 500 && e.apiMessage) return { error: 'turned_down', said: e.apiMessage.slice(0, 400) }
  return { error: 'api_error', status: e.status }
}

// Asks Claude whether the key works for the coach. Costs nothing: it only looks the model up.
export async function tryKey(apiKey: string): Promise<ClaudeProblem | null> {
  try {
    await new Anthropic({ apiKey, maxRetries: 1, timeout: 15_000 }).models.retrieve(COACH_MODEL)
    return null
  } catch (e) {
    return claudeProblem(e)
  }
}
