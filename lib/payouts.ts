import { tradingDate, type RiskTrade } from './risk'
import type { Account, Payout } from './types'

// Payout eligibility for prop-firm funded accounts. Rules are per firm/size and
// copied from the firm's own dashboard — Apex changes them, so VERIFY there.
export interface PayoutRules {
  label: string
  minTradingDays: number      // trading days since the last payout (or account start)
  qualifyingDayProfit: number // a "qualifying" day nets at least this
  minQualifyingDays: number
  consistencyPct: number      // no single day may exceed this share of total profit
  safetyNet: number           // balance that must stay in the account after a payout
  minPayout: number
  firstPayoutCap: number | null
}

// Apex 50K EOD performance account — the eligibility checks shown on the Apex
// dashboard's Payout tab (Nov 2026): 5 trading days, 5 days with $250+ profit,
// 50% consistency, minimum balance $52,600 (= $52,100 safety net + $500 minimum).
const APEX_50K_EOD: PayoutRules = {
  label: 'Apex 50K EOD',
  minTradingDays: 5,
  qualifyingDayProfit: 250,
  minQualifyingDays: 5,
  consistencyPct: 0.5,
  safetyNet: 52100,
  minPayout: 500,
  firstPayoutCap: 1500,
}

export function payoutRulesFor(account: Account): PayoutRules | null {
  if (account.kind !== 'performance') return null
  if (account.prop_firm === 'Apex 50K EOD' && account.starting_balance === 50000) return APEX_50K_EOD
  return null
}

// Payouts that took money out of the account (everything but denied).
export function deductedPayouts(payouts: Payout[]): Payout[] {
  return payouts.filter(p => p.status !== 'denied')
}

export interface PayoutCheck { name: string; ok: boolean; detail: string }

export interface PayoutEligibility {
  since: string | null       // window starts after this payout date (null = account start)
  days: { date: string; pnl: number }[]
  windowProfit: number
  qualifyingDays: number
  bestDay: { date: string; pnl: number } | null
  bestDayPct: number | null
  checks: PayoutCheck[]
  eligible: boolean
  maxRequest: number          // what could be requested right now (0 if not eligible)
  payoutNumber: number        // the number the NEXT payout would be
}

const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// Everything restarts after a payout: trading days, qualifying days and the
// consistency rule only count trading days AFTER the last non-denied payout.
export function computePayoutEligibility(
  rules: PayoutRules,
  trades: RiskTrade[],
  payouts: Payout[],
  balance: number,
): PayoutEligibility {
  const taken = deductedPayouts(payouts).sort((a, b) => a.requested_on.localeCompare(b.requested_on))
  const since = taken.length ? taken[taken.length - 1].requested_on : null

  const byDay = new Map<string, number>()
  for (const t of trades) {
    if (t.net_pnl == null) continue
    const td = tradingDate(t.date, t.time)
    if (since && td <= since) continue
    byDay.set(td, (byDay.get(td) ?? 0) + t.net_pnl)
  }
  const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, pnl]) => ({ date, pnl: Math.round(pnl * 100) / 100 }))
  const windowProfit = Math.round(days.reduce((s, d) => s + d.pnl, 0) * 100) / 100
  const qualifyingDays = days.filter(d => d.pnl >= rules.qualifyingDayProfit).length
  const bestDay = days.reduce<{ date: string; pnl: number } | null>((b, d) => (d.pnl > 0 && (!b || d.pnl > b.pnl) ? d : b), null)
  const bestDayPct = bestDay && windowProfit > 0 ? bestDay.pnl / windowProfit : null
  // Approved = Apex has processed it (deducted); only a request awaiting review is pending.
  const pending = taken.filter(p => p.status === 'requested')
  const minBalance = rules.safetyNet + rules.minPayout

  const checks: PayoutCheck[] = [
    { name: `${rules.minTradingDays} trading days`, ok: days.length >= rules.minTradingDays,
      detail: `${days.length} of ${rules.minTradingDays} trading days${since ? ' since the last payout' : ''}` },
    { name: `${rules.minQualifyingDays} days with ${usd(rules.qualifyingDayProfit)}+ profit`, ok: qualifyingDays >= rules.minQualifyingDays,
      detail: `${qualifyingDays} of ${rules.minQualifyingDays} qualifying days` },
    { name: `Consistency (${Math.round(rules.consistencyPct * 100)}%)`, ok: bestDayPct !== null && bestDayPct <= rules.consistencyPct,
      detail: bestDayPct === null
        ? 'No profit in this window yet'
        : `Best day ${usd(bestDay!.pnl)} is ${(bestDayPct * 100).toFixed(1)}% of ${usd(windowProfit)}` },
    { name: 'Minimum payout balance', ok: balance >= minBalance,
      detail: `Balance ${usd(balance)} vs ${usd(minBalance)} needed (${usd(rules.safetyNet)} safety net + ${usd(rules.minPayout)} minimum)` },
    { name: 'No pending payout', ok: pending.length === 0,
      detail: pending.length ? `${pending.length} request${pending.length > 1 ? 's' : ''} awaiting Apex review` : 'None pending' },
  ]
  const eligible = checks.every(c => c.ok)
  const payoutNumber = taken.length + 1
  const cap = payoutNumber === 1 ? rules.firstPayoutCap : null
  const room = Math.max(0, balance - rules.safetyNet)
  const maxRequest = eligible ? Math.round(Math.min(room, cap ?? Infinity) * 100) / 100 : 0

  return { since, days, windowProfit, qualifyingDays, bestDay, bestDayPct, checks, eligible, maxRequest, payoutNumber }
}
