// Pages get what they need from one read, the database's open_page function (lib/openPage), or
// from separate reads when it isn't there. Both have to say the same, and only about the person
// asking. This runs the real function in a test database; all the data is made up.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createClient } from '@supabase/supabase-js'
import { limitsFrom, readLimits } from '@/supabase/functions/market-signals/planRisk'
import { accountMatch } from '../accounts'
import { api, emptyProject, files, signIn } from './project'

const state = vi.hoisted(() => ({ who: null as string | null, fetch: null as unknown as typeof fetch, cookie: 'lead' as string | undefined }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (state.cookie ? { value: state.cookie } : undefined) }) }))
vi.mock('@/lib/supabase/sessionUser', () => ({ sessionUser: async () => (state.who ? { id: state.who, email: null } : null) }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => client() }))
const client = () => createClient('http://test.local', 'key', { global: { fetch: state.fetch }, auth: { persistSession: false } })

const NOW = new Date('2026-10-21T14:00:00Z') // Wednesday, 10:00 in New York
const DAY = '2026-10-21'
const EVAL = 'a0000000-0000-4000-8000-00000000000'

// Accounts 1-4 are mine; 5 is someone else's.
const journal = (me: string, other: string) => `
  insert into accounts (id, user_id, name, status, sort_order, created_at, eval_start_date, daily_loss_limit, max_contracts) values
    ('${EVAL}1', '${me}', 'Running evaluation', 'active', 1, '2026-09-01', '2026-10-05', 600, 5),
    ('${EVAL}2', '${me}', 'Starts next month', 'active', 1, '2026-08-01', '2026-11-02', 450.5, null),
    ('${EVAL}3', '${me}', 'Failed one', 'failed', 0, '2026-07-01', null, 100, 2),
    ('${EVAL}4', '${me}', 'Nothing in it', 'active', 2, '2026-07-01', null, null, null),
    ('${EVAL}5', '${other}', 'Not mine', 'active', 0, '2026-07-01', null, 50, 1);
  insert into trades (user_id, account_id, symbol, asset_type, side, date, time, created_at, entry_price, entry_qty, exit_qty, net_pnl, point_value, mae_price, mfe_price)
    select case when a = 5 then '${other}' else '${me}' end::uuid, ('${EVAL}' || a)::uuid, 'MNQ', 'futures', case when i % 2 = 0 then 'long' else 'short' end,
      date '2026-09-20' + i % 32, case when i % 9 > 0 then time '00:00' + (i * 37 % 1440) * interval '1 minute' end, timestamptz '2026-10-01 12:00:00.123456+00' + i % 5 * interval '1 hour',
      27000.25 + i, 1 + (i % 7 > 1)::int, case when i % 11 > 0 then 1 end, case when i % 11 > 0 then (i % 13 - 6) * 25.25 end, 2, 26990.5 + i, null
    from generate_series(1, 1300) i cross join generate_series(1, 5) a where a = 1 or (a in (2, 3, 5) and i <= 60);
  insert into trades (user_id, account_id, symbol, asset_type, side, date, time, entry_price, net_pnl) values
    ('${me}', '${EVAL}1', 'MNQ', 'futures', 'long', '2026-10-04', '18:30', 27000, 11), -- Sunday evening: the evaluation's first day
    ('${me}', '${EVAL}1', 'MNQ', 'futures', 'long', '2026-10-04', '10:00', 27000, 22), -- before it
    ('${me}', null, 'ES', 'futures', 'short', '2026-10-20', '23:59', 6000, 33);        -- in no account
  insert into payouts (user_id, account_id, requested_on, amount, status)
    select case when a = 5 then '${other}' else '${me}' end::uuid, ('${EVAL}' || a)::uuid, date '2026-10-10' - n, 100.55 * n, (array['requested', 'approved', 'paid', 'denied'])[n]
    from generate_series(1, 4) n cross join generate_series(1, 5) a;
  insert into trading_goals (user_id, scope, period, profit_target, loss_limit) values
    ('${me}', 'lead', 'week', 2000, 900.5), ('${me}', 'lead', 'month', null, 3000), ('${me}', '${EVAL}1', 'week', 500, null), ('${other}', 'lead', 'week', 1, 1);
  insert into trading_plan (user_id, plan_text, blocked_sessions, max_trades_per_day, rules_from, max_loss_per_trade, entry_start, entry_end) values
    ('${me}', 'My private plan', '{asia,ny_pm}', 3, '2026-10-01', 185, '05:00', '11:00'), ('${other}', 'Theirs', '{}', 9, null, 1, null, null);
  insert into backup_prefs (user_id, weekly, updated_at) values ('${me}', true, '2026-10-01 10:00:00+00'), ('${other}', false, now());
  insert into backup_runs (user_id, week, started_at, status, bytes, detail) values
    ('${me}', '2026-10-04', '2026-10-04 20:00:00+00', 'sent', 1000, null), ('${me}', '2026-10-11', '2026-10-11 20:00:00+00', 'sent', 2000, null),
    ('${me}', '2026-10-18', '2026-10-18 20:00:00.5+00', 'error', null, 'mail server said no'), ('${other}', '2026-10-18', '2026-10-19 20:00:00+00', 'sent', 5, 'theirs');
  insert into market_events (source, date, time, kind, name) select 'forexfactory', date '2026-01-01' + i / 2 * 7, case when i % 3 > 0 then '08:30' end, (array['CPI', 'NFP', 'OTHER', 'FOMC'])[1 + i % 4], 'Release ' || i from generate_series(1, 1100) i;
  insert into market_calendar_syncs (ran_at, source, status, covered_from, covered_to, detail) values
    ('2026-10-20 11:05:00+00', 'forexfactory', 'ok', '2026-10-18', '2026-10-24', null), ('2026-10-01 11:05:00+00', 'fed', 'ok', '2026-01-01', '2026-12-31', null),
    ('2026-10-20 23:05:00+00', 'forexfactory', 'error', null, null, 'newest'), ('2026-10-19 23:05:00+00', 'forexfactory', 'error', null, null, 'older'), ('2026-10-21 11:05:00+00', 'fed', 'error', null, null, 'another list');
  insert into market_capture_log (ran_at, symbol, status, detail) values ('2026-10-19 23:15:00+00', 'MNQ', 'ok', 'older'), ('2026-10-20 23:15:00+00', 'MNQ', 'partial', 'newest'), ('2026-10-20 23:20:00+00', 'MNQ', 'error', 'failed after');
  insert into market_signals (trading_day, signal, triggered, value, baseline, ratio, detail, created_at) values
    ('${DAY}', 'quiet_overnight', true, 101.25, 200.5, 0.505, '{"rthAvg": "400.5", "note": "x"}', '2026-10-21 09:00:00+00'), ('${DAY}', 'big_day_smaller', false, 1, 2, 0.5, '{}', '2026-10-21 13:45:00+00'),
    ('2026-10-20', 'quiet_overnight', true, 1, 1, 1, '{}', '2026-10-20 09:00:00+00');
`

// Everything a page can ask lib/session for, on a server that has just started.
async function ask(userId: string) {
  vi.resetModules()
  const s = await import('../session')
  const { accounts } = await s.getAccountContext(userId)
  return {
    context: await s.getAccountContext(userId), plan: await s.getPlanRules(userId), rules: await s.getRuleCheck(userId),
    calendar: await s.getMarketCalendar(), signals: await s.getTodaySignals(), capture: await s.getMarketCapture(), backup: await s.getBackupStatus(userId),
    goals: await Promise.all(['lead', 'all', `${EVAL}1`].map(async x => goalsByPeriod((await s.getGoals(userId, x)).data))),
    limits: limitsFrom(...await s.getTradeLimits(userId).then(l => [l!.accounts, l!.plan, l!.trades, DAY] as const)),
    risk: await Promise.all(accounts.map(a => s.getRiskInputs(a.id))),
  }
}
const goalsByPeriod = (rows: { period: string; profit_target: number | null; loss_limit: number | null }[] | null) =>
  Object.fromEntries((rows ?? []).map(g => [g.period, [g.profit_target, g.loss_limit]]))

describe('one read for a page', () => {
  let db: PGlite, me: string, other: string
  let seen: string[] = []
  const signedIn = (who: string | null) => { state.who = who; seen = []; state.fetch = api(db, who, seen) }
  // The same without the function: a project whose migration hasn't run.
  const apart = (who: string) => {
    signedIn(who)
    const all = state.fetch
    state.fetch = async (i, init) => (String(i).includes('/rpc/open_page') ? new Response('{"code":"PGRST202","message":"no such function"}', { status: 404 }) : all(i, init))
  }
  beforeAll(async () => {
    db = await emptyProject()
    await db.exec(files.map(f => f.sql).join('\n'));
    [me, other] = [await signIn(db), await signIn(db)]
    await db.exec(journal(me, other))
  }, 60_000)
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); state.cookie = 'lead' })
  afterAll(async () => { vi.useRealTimers(); await db?.close() })

  it.each([['every account together', 'lead'], ['one account', `${EVAL}1`], ['no choice saved', undefined]])('says the same as the separate reads: %s', async (_, cookie) => {
    state.cookie = cookie
    apart(me)
    const separate = await ask(me)
    signedIn(me)
    const together = await ask(me)
    expect(together).toEqual(separate)
    expect(new Set(seen)).toEqual(new Set(['rpc/open_page', 'trades', 'payouts'])) // those two for the failed account only

    // and that it's the right answer, not the same nothing twice
    expect(together.context.accounts.map(a => a.name)).toEqual(['Failed one', 'Starts next month', 'Running evaluation', 'Nothing in it'])
    expect(together.context.selection).toBe(cookie ?? `${EVAL}2`)
    expect(together.plan.rules).toMatchObject({ blocked_sessions: ['asia', 'ny_pm'], max_loss_per_trade: 185, entry_start: '05:00', entry_end: '11:00' })
    expect(together.limits).toEqual({ daily: 450.5, perTrade: 185, contracts: 2 })
    expect(together.goals).toEqual([{ week: [2000, 900.5], month: [null, 3000] }, {}, { week: [500, null] }])
    expect(together.backup).toMatchObject({ ready: true, weekly: true, sent: { bytes: 2000 }, failed: { detail: 'mail server said no' } })
    expect(together.calendar.health).toMatchObject({ live: true, lastError: { detail: 'newest' } })
    expect(together.capture).toMatchObject({ ok: { detail: 'newest' }, failed: { detail: 'failed after' } })
    expect(together.signals.map(x => [x.signal, x.triggered, x.ratio])).toEqual([['quiet_overnight', true, 0.505], ['big_day_smaller', false, 0.5]])
    const [failed, later, running, empty] = together.risk
    expect([failed, later, running, empty].map(r => [r.trades.length > 0, r.payouts.length])).toEqual([[true, 3], [true, 3], [true, 3], [false, 3]])
    expect(running.trades.map(t => t.net_pnl)).toContain(11)
    expect(running.trades.map(t => t.net_pnl)).not.toContain(22)
    expect(running.trades.every(t => t.date >= '2026-10-04')).toBe(true)
    expect(later.trades).toHaveLength(60) // it hasn't started yet, so nothing is cut off
  })

  // What a page reads itself doesn't wait for the accounts, unless the saved view can't be used.
  it.each([
    ['every account together', 'lead', ['lead']], ['all accounts', 'all', ['all']], ['one of mine', `${EVAL}3`, [`${EVAL}3`]],
    ['someone else’s account', `${EVAL}5`, [`${EVAL}5`, `${EVAL}2`]], ['a deleted account', `${EVAL}9`, [`${EVAL}9`, `${EVAL}2`]],
    ['nonsense', 'x&select=*', [`${EVAL}2`]], ['nothing saved', undefined, [`${EVAL}2`]],
  ])('starts a page’s own reads at once: %s', async (_, cookie, asked) => {
    state.cookie = cookie
    signedIn(me)
    const all = state.fetch
    let accountsIn = false
    state.fetch = async (i, init) => { const r = await all(i, init); if (String(i).includes('/rpc/open_page')) accountsIn = true; return r }
    vi.resetModules()
    const s = await import('../session')
    const reads: [string, boolean][] = []
    const { selection, data } = await s.readForView(me, async view => {
      reads.push([view, accountsIn])
      const { data: rows } = await client().from('trades').select('account_id').eq('user_id', me).match(accountMatch(view)).limit(2000)
      return rows!.map(r => r.account_id as string | null)
    })
    expect(reads).toEqual(asked.map((view, i) => [view, i > 0 || asked[0] !== cookie]))
    expect(selection).toBe((await s.getAccountContext(me)).selection)
    expect(selection).toBe(asked.at(-1))
    expect(new Set(data)).toEqual(new Set(['lead', 'all'].includes(selection) ? [`${EVAL}1`, `${EVAL}2`, `${EVAL}3`, null] : [selection]))
  })

  it('gives the card the same limits as the morning email', async () => {
    signedIn(me)
    const { limits } = await ask(me)
    expect(limits).toEqual(await readLimits(client(), me, DAY))
  })

  it('shows nobody anything of someone else’s', async () => {
    const page = async (who: string | null) => {
      signedIn(who)
      const { loadOpenPage } = await import('../openPage')
      return loadOpenPage(client())
    }
    const [mine, theirs, nobodys] = [await page(me), await page(other), await page(await signIn(db))]
    expect(Object.keys(mine!.risk).sort()).toEqual([`${EVAL}1`, `${EVAL}2`, `${EVAL}4`])
    expect(JSON.stringify(mine)).not.toMatch(/Not mine|theirs|My private plan/)
    expect(theirs!.accounts.map(a => a.name)).toEqual(['Not mine'])
    expect(Object.keys(theirs!.risk)).toEqual([`${EVAL}5`])
    expect(nobodys).toMatchObject({ accounts: [], plan: null, goals: [], sizes: [], risk: {}, backup: { pref: null, sent: null, failed: null } })
    expect(nobodys!.calendar).toEqual(mine!.calendar) // the market lists are everyone's
    expect(mine!.calendar.events.length).toBeGreaterThan(1100)
    expect(await page(null)).toBeNull() // signed out
    const may = (who: string) => `has_function_privilege('${who}', 'public.open_page(date, date)', 'execute')`
    expect((await db.query(`select ${may('anon')} signed_out, ${may('authenticated')} signed_in`)).rows).toEqual([{ signed_out: false, signed_in: true }])
  })

  it('works for someone who has just joined', async () => {
    const who = await signIn(db)
    state.cookie = undefined
    apart(who)
    const separate = await ask(who)
    signedIn(who)
    expect(await ask(who)).toEqual(separate)
    expect(separate.context).toEqual({ accounts: [], selection: 'all' })
    expect(await (await import('../session')).readForView(who, async view => view)).toEqual({ selection: 'all', data: 'all' })
  })

  it('applies a settings change that’s due before the page shows', async () => {
    await db.exec(`set session_replication_role = replica; update accounts set pending_changes = '{"daily_loss_limit": 700}', pending_effective_date = '2026-10-21' where id = '${EVAL}1'; set session_replication_role = default`)
    signedIn(me)
    const { context, rules } = await ask(me)
    expect(context.accounts.find(a => a.id === `${EVAL}1`)).toMatchObject({ daily_loss_limit: 700, pending_changes: null })
    expect(rules.limits[`${EVAL}1`]).toMatchObject({ daily_loss_limit: 700 })
    expect(seen).toContain('rpc/apply_due_account_settings')
  })
})
