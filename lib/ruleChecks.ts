import type { SupabaseClient } from '@supabase/supabase-js'
import type { Rule } from './types'
import type { RuleCheckDay } from './adherence'
import { fetchAll } from './supabase/fetchAll'

// Saved rule check-offs grouped by journal day. journal_rules hangs off
// journal_entries (not user_id), so join on the entry id here; RLS already limits
// both tables to the signed-in user. `loaded`: the entries, when the caller reads them too.
export async function loadRuleChecks(supabase: SupabaseClient, userId: string, loaded?: PromiseLike<{ data: { id: string; date: string }[] }>): Promise<{ rules: Rule[]; days: RuleCheckDay[] }> {
  const [{ data: rules }, { data: entries }, { data: checks }] = await Promise.all([
    supabase.from('rules').select('*').eq('user_id', userId).order('sort_order').limit(500),
    // Paged: PostgREST caps each request at 1,000 rows, so .limit(5000/50000) alone
    // silently dropped check-offs once a user had ~1,000 of them.
    loaded ?? fetchAll((from, to) => supabase.from('journal_entries').select('id, date').eq('user_id', userId)
      .order('id').range(from, to), 5000),
    fetchAll((from, to) => supabase.from('journal_rules').select('journal_entry_id, rule_id, followed')
      .order('id').range(from, to), 50000),
  ])
  const dateById = new Map((entries ?? []).map(e => [e.id as string, e.date as string]))
  const byDate = new Map<string, RuleCheckDay>()
  for (const c of checks ?? []) {
    const date = dateById.get(c.journal_entry_id)
    if (!date) continue
    const day = byDate.get(date) ?? { date, checks: [] }
    day.checks.push({ rule_id: c.rule_id, followed: c.followed })
    byDate.set(date, day)
  }
  return { rules: rules ?? [], days: [...byDate.values()] }
}
