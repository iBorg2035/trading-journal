// Rules adherence — does following the checklist actually pay? Compares day P&L on
// days every checked rule was followed against days at least one was broken, and
// breaks it down per rule. Only days that have BOTH a recorded checklist and closed
// trades count toward P&L — a day with no checklist says nothing about adherence,
// and a no-trade day has no P&L to compare.

export interface RuleCheckDay {
  date: string // journal day (YYYY-MM-DD), matched against trade.date like the Journal day view
  checks: { rule_id: string; followed: boolean }[]
}

export interface AdherenceBucket {
  days: number
  pnl: number
  avgPnl: number | null
  greenDays: number
}

export interface RuleAdherence {
  ruleId: string
  name: string
  recordedDays: number // days this rule was checked or left unchecked on a saved checklist
  followedPct: number | null
  followed: AdherenceBucket
  broken: AdherenceBucket
}

export interface AdherenceStats {
  daysWithChecklist: number
  daysWithTrades: number // ...of those, days with closed trades in view (the ones with P&L to compare)
  allFollowed: AdherenceBucket
  someBroken: AdherenceBucket
  perRule: RuleAdherence[]
}

function bucket(pnls: number[]): AdherenceBucket {
  const pnl = pnls.reduce((s, p) => s + p, 0)
  return {
    days: pnls.length,
    pnl: Math.round(pnl * 100) / 100,
    avgPnl: pnls.length ? Math.round((pnl / pnls.length) * 100) / 100 : null,
    greenDays: pnls.filter(p => p > 0).length,
  }
}

export function computeAdherence(
  days: RuleCheckDay[],
  rules: { id: string; name: string }[],
  trades: { date: string; net_pnl: number | null }[],
): AdherenceStats {
  // Closed-trade P&L per day; open positions (net_pnl NULL) are skipped.
  const dayPnl = new Map<string, number>()
  for (const t of trades) {
    if (t.net_pnl == null) continue
    dayPnl.set(t.date, (dayPnl.get(t.date) ?? 0) + t.net_pnl)
  }

  const recorded = days.filter(d => d.checks.length > 0)
  const allFollowed: number[] = []
  const someBroken: number[] = []
  const perRuleFollowed = new Map<string, number[]>()
  const perRuleBroken = new Map<string, number[]>()
  const perRuleCounts = new Map<string, { recorded: number; followed: number }>()

  for (const d of recorded) {
    for (const c of d.checks) {
      const n = perRuleCounts.get(c.rule_id) ?? { recorded: 0, followed: 0 }
      n.recorded++
      if (c.followed) n.followed++
      perRuleCounts.set(c.rule_id, n)
    }
    const pnl = dayPnl.get(d.date)
    if (pnl === undefined) continue
    ;(d.checks.every(c => c.followed) ? allFollowed : someBroken).push(pnl)
    for (const c of d.checks) {
      const m = c.followed ? perRuleFollowed : perRuleBroken
      m.set(c.rule_id, [...(m.get(c.rule_id) ?? []), pnl])
    }
  }

  const perRule: RuleAdherence[] = rules
    .filter(r => perRuleCounts.has(r.id))
    .map(r => {
      const n = perRuleCounts.get(r.id)!
      return {
        ruleId: r.id,
        name: r.name,
        recordedDays: n.recorded,
        followedPct: n.recorded ? n.followed / n.recorded : null,
        followed: bucket(perRuleFollowed.get(r.id) ?? []),
        broken: bucket(perRuleBroken.get(r.id) ?? []),
      }
    })

  return {
    daysWithChecklist: recorded.length,
    daysWithTrades: allFollowed.length + someBroken.length,
    allFollowed: bucket(allFollowed),
    someBroken: bucket(someBroken),
    perRule,
  }
}
