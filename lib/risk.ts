import type { AccountSettings } from './types'

// Local-date string. toISOString() is UTC and rolls to tomorrow in the US evening,
// which would attribute an evening-session trade to the wrong calendar day.
export function localISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Minimal shape the risk math needs. `date` is day-granularity, so `time` and
// `created_at` are tiebreakers for a deterministic intraday equity sequence.
// The optional excursion fields let intraday trailing-drawdown math approximate
// UNREALIZED equity extremes (Apex-style firms trail live P&L peaks, not closes).
export interface RiskTrade {
  date: string
  time: string | null
  created_at: string | null
  // NULL marks an open position — no realized P&L yet, but its MAE/MFE (if
  // journaled) still needs to feed the intraday unrealized-excursion check below.
  net_pnl: number | null
  side?: string | null
  asset_type?: string | null
  entry_price?: number | null
  entry_qty?: number | null
  exit_qty?: number | null
  point_value?: number | null
  mae_price?: number | null
  mfe_price?: number | null
}

// Money taken out of the account (a prop-firm payout). Lowers the balance on its
// day without counting as trading P&L. Denied payouts must be filtered out by the caller.
export interface RiskPayout { date: string; amount: number }

// Payout statuses that have come off the account balance.
export const PAYOUT_DEDUCTED = ['requested', 'approved', 'paid'] as const

function chronoKey(t: RiskTrade): string {
  return `${t.date} ${t.time ?? '00:00:00'} ${t.created_at ?? ''}`
}

// Dollar excursions while the trade was open, from journaled MAE/MFE prices.
// Returns null when there's nothing usable. Implausible futures values (>25% from
// entry — points typed where a price belongs) are ignored per-side so one data-entry
// typo can't fabricate an account breach.
function unrealizedExcursions(t: RiskTrade): { fav: number; adv: number } | null {
  if (t.entry_price == null || t.entry_price <= 0 || !t.side) return null
  if (t.mae_price == null && t.mfe_price == null) return null
  // A still-open position has no exit_qty yet — fall back to entry_qty, or the
  // excursion collapses to 1 contract regardless of the actual position size.
  const qty = t.exit_qty || t.entry_qty || 1
  const pv = t.point_value || 1
  const isLong = t.side === 'long'
  const plausible = (p: number) => t.asset_type !== 'futures' || Math.abs(p - t.entry_price!) / t.entry_price! <= 0.25
  const fav = t.mfe_price != null && plausible(t.mfe_price)
    ? Math.max(0, (isLong ? t.mfe_price - t.entry_price : t.entry_price - t.mfe_price)) * qty * pv
    : 0
  const adv = t.mae_price != null && plausible(t.mae_price)
    ? Math.max(0, (isLong ? t.entry_price - t.mae_price : t.mae_price - t.entry_price)) * qty * pv
    : 0
  if (fav === 0 && adv === 0) return null
  return { fav, adv }
}

// Futures trade on a session that starts at 6pm (Globex open), not local midnight.
// A trade timestamped 18:00 or later belongs to the FOLLOWING calendar day's trading
// day, so a Sunday-evening loss counts toward Monday's daily limit / EOD bucket,
// not Sunday's. Trades with no time are assumed already dated to their trading day.
export function tradingDate(date: string, time: string | null): string {
  if (!time) return date
  const h = parseInt(time.slice(0, 2), 10)
  if (!Number.isFinite(h) || h < 18) return date
  return shiftDateISO(date, 1)
}

// The trading day currently in progress, from a wall-clock `now`. Only valid when
// `now`'s LOCAL clock is the trader's own — i.e. called from the browser (client
// components). A Vercel server function's local clock is UTC, not America/New_York,
// so calling this server-side silently computes the wrong trading day — use
// serverCurrentTradingDate() there instead.
export function currentTradingDate(now: Date): string {
  if (now.getHours() < 18) return localISO(now)
  const d = new Date(now)
  d.setDate(d.getDate() + 1)
  return localISO(d)
}

// Add/subtract whole days from an ISO date string using UTC-safe arithmetic — avoids
// any dependency on the server process's local timezone (unlike `new Date(iso)` +
// `.setDate()` + `.getFullYear()`, which read back through the local zone).
export function shiftDateISO(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

// Server-safe equivalent of currentTradingDate() — explicitly resolves "now" in
// America/New_York regardless of the server process's own timezone (Vercel functions
// run in UTC), so the 6pm trading-day rollover lands on the correct ET day.
// Today's ET CALENDAR date (YYYY-MM-DD), from any clock — no 18:00 rollover. For
// filters on the raw `date` column (exports) and calendar deadlines (expiry), where
// the trading day would jump to tomorrow every evening. ('en-CA' = YYYY-MM-DD.)
export function etCalendarDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now)
}

export function serverCurrentTradingDate(): string {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false,
  })
  const parts = Object.fromEntries(fmt.formatToParts(new Date()).map(p => [p.type, p.value]))
  const date = `${parts.year}-${parts.month}-${parts.day}`
  const hour = parseInt(parts.hour, 10) % 24 // hour12:false can render midnight as "24"
  return hour < 18 ? date : shiftDateISO(date, 1)
}

// Dollar value of a 1-point (1.0 price unit) move for common futures contracts.
// Shared by the trade modal (auto-fill) and the CSV importer (fallback when the file
// has no multiplier). A wrong point_value corrupts saved P&L permanently, so cover
// the liquid CME/CBOT/NYMEX/COMEX contracts, not just equity indexes.
export const FUTURES_POINT_VALUES: Record<string, number> = {
  // Equity indexes
  MES: 5, ES: 50,
  MNQ: 2, NQ: 20,
  MYM: 0.5, YM: 5,
  M2K: 5, RTY: 50,
  // Energy
  MCL: 100, CL: 1000,
  NG: 10000, MNG: 2500, QG: 2500,
  // Metals
  MGC: 10, GC: 100,
  SI: 5000, SIL: 1000,
  HG: 25000, MHG: 2500,
  // Rates (per 1.0 point of the quoted price, e.g. 118.50 -> 119.50)
  ZB: 1000, ZN: 1000, ZF: 1000, ZT: 2000,
  // FX (per 1.0 of the quoted rate — e.g. EUR/USD 1.0850; a 0.0050 move on 6E = $625)
  '6E': 125000, '6B': 62500, '6A': 100000, 'M6E': 12500,
  // Crypto
  MBT: 0.1, MET: 0.1,
}

export const DEFAULT_ACCOUNT: AccountSettings = {
  user_id: '',
  starting_balance: 50000,
  prop_firm: null,
  daily_loss_limit: null,
  daily_profit_target: null,
  trailing_drawdown: null,
  trailing_locks_at_initial: true,
  trailing_mode: 'intraday',
  max_contracts: null,
  risk_per_trade_pct: 1,
  eval_start_date: null,
  updated_at: null,
  trailing_lock_offset: 0,
}

// Common prop-firm rule sets. These are STARTING POINTS — firms change rules and
// run promos; every value stays user-editable. Apex trails with no daily limit;
// Topstep adds an end-of-day daily loss limit. Both lock the trailing floor at the
// starting balance once reached.
export interface PropFirmPreset {
  label: string
  starting_balance: number
  trailing_drawdown: number | null
  daily_loss_limit: number | null
  daily_profit_target: number | null
  trailing_locks_at_initial: boolean
  trailing_mode: 'intraday' | 'eod'
  trailing_lock_offset?: number
}

export const PROP_FIRM_PRESETS: PropFirmPreset[] = [
  // Apex EOD-trail accounts (2026): 50K = $2,000 drawdown, recalculated at the
  // 4:59pm ET close, stops trailing at start + $100. Apex's own daily loss limit
  // (50K: $1,000) pauses trading rather than failing the account. VERIFY against your
  // Apex dashboard — Apex changes these rules.
  { label: 'Apex 50K EOD', starting_balance: 50000, trailing_drawdown: 2000, daily_loss_limit: 1000, daily_profit_target: null, trailing_locks_at_initial: true, trailing_mode: 'eod', trailing_lock_offset: 100 },
  { label: 'Apex 50K', starting_balance: 50000, trailing_drawdown: 2500, daily_loss_limit: null, daily_profit_target: 3000, trailing_locks_at_initial: true, trailing_mode: 'intraday' },
  { label: 'Apex 100K', starting_balance: 100000, trailing_drawdown: 3000, daily_loss_limit: null, daily_profit_target: 6000, trailing_locks_at_initial: true, trailing_mode: 'intraday' },
  { label: 'Apex 150K', starting_balance: 150000, trailing_drawdown: 5000, daily_loss_limit: null, daily_profit_target: 9000, trailing_locks_at_initial: true, trailing_mode: 'intraday' },
  { label: 'Topstep 50K', starting_balance: 50000, trailing_drawdown: 2000, daily_loss_limit: 1000, daily_profit_target: 3000, trailing_locks_at_initial: true, trailing_mode: 'intraday' },
  { label: 'Topstep 100K', starting_balance: 100000, trailing_drawdown: 3000, daily_loss_limit: 2000, daily_profit_target: 6000, trailing_locks_at_initial: true, trailing_mode: 'intraday' },
  { label: 'Topstep 150K', starting_balance: 150000, trailing_drawdown: 4500, daily_loss_limit: 3000, daily_profit_target: 9000, trailing_locks_at_initial: true, trailing_mode: 'intraday' },
  // Lucid Trading — EOD trailing drawdown (recalculates at 4:45 PM EST market close, not intraday).
  // LucidFlex: no daily loss limit. LucidPro: has a daily loss limit.
  { label: 'Lucid Flex 50K', starting_balance: 50000, trailing_drawdown: 2000, daily_loss_limit: null, daily_profit_target: 3000, trailing_locks_at_initial: true, trailing_mode: 'eod' },
  { label: 'Lucid Flex 100K', starting_balance: 100000, trailing_drawdown: 3000, daily_loss_limit: null, daily_profit_target: 6000, trailing_locks_at_initial: true, trailing_mode: 'eod' },
  { label: 'Lucid Flex 150K', starting_balance: 150000, trailing_drawdown: 4500, daily_loss_limit: null, daily_profit_target: 9000, trailing_locks_at_initial: true, trailing_mode: 'eod' },
  { label: 'Lucid Pro 50K', starting_balance: 50000, trailing_drawdown: 2000, daily_loss_limit: 600, daily_profit_target: 3000, trailing_locks_at_initial: true, trailing_mode: 'eod' },
  { label: 'Lucid Pro 100K', starting_balance: 100000, trailing_drawdown: 3000, daily_loss_limit: 1200, daily_profit_target: 6000, trailing_locks_at_initial: true, trailing_mode: 'eod' },
  { label: 'Lucid Pro 150K', starting_balance: 150000, trailing_drawdown: 4500, daily_loss_limit: 2700, daily_profit_target: 9000, trailing_locks_at_initial: true, trailing_mode: 'eod' },
]

// Warning thresholds shared by the Risk page and the app-wide alert banner.
export const DAILY_LOSS_WARN_PCT = 0.75 // warn once 75% of the daily loss limit is used
export const TRAILING_WARN_PCT = 0.25   // warn once the cushion is under 25% of the trailing drawdown

export interface EquityPoint {
  date: string
  equity: number
  floor: number | null // trailing-drawdown blow-up level at this point, if configured
}

export interface AccountStatus {
  startingBalance: number
  totalPnl: number    // trading P&L only — payouts excluded
  totalPayouts: number
  balance: number     // start + trading P&L - payouts

  // Trailing drawdown
  hasTrailing: boolean
  highWaterMark: number
  drawdownFloor: number // equity level that fails the account
  cushion: number       // dollars left before the floor is hit
  cushionPct: number    // cushion as a fraction of the trailing-drawdown size (0..1+)
  trailingLocked: boolean
  trailingBreached: boolean

  // Daily loss limit / profit target (today, local time)
  hasDailyLimit: boolean
  todayPnl: number
  dailyLossLimit: number | null
  dailyLossRemaining: number | null // dollars left before the limit; clamped at >= 0
  dailyLossUsedPct: number | null   // 0..1+ of the limit consumed by today's loss
  dailyLimitBreached: boolean
  hasProfitTarget: boolean
  dailyProfitTarget: number | null
  dailyProfitHit: boolean

  equityCurve: EquityPoint[]
}

export function computeAccountStatus(
  trades: RiskTrade[],
  settings: AccountSettings,
  now: Date = new Date(),
  payouts: RiskPayout[] = [],
): AccountStatus {
  const start = settings.starting_balance || 0
  // A payout is a withdrawal at that day's close (17:00 — after the day's trades,
  // before the evening session that already belongs to the next trading day). It
  // lowers equity but is not P&L: it neither raises nor erases the high-water mark
  // (in EOD mode the day's close folded into the HWM is the close AS TRADED, i.e.
  // before the payout), and the daily loss limit ignores it.
  type Step = { kind: 'trade'; t: RiskTrade; key: string } | { kind: 'payout'; p: RiskPayout; key: string }
  const sorted: Step[] = [
    ...trades.map(t => ({ kind: 'trade' as const, t, key: chronoKey(t) })),
    ...payouts.map(p => ({ kind: 'payout' as const, p, key: `${p.date} 17:00:00` })),
  ].sort((a, b) => a.key.localeCompare(b.key))
  let paidOut = 0

  const trailing = settings.trailing_drawdown && settings.trailing_drawdown > 0 ? settings.trailing_drawdown : null
  const eodMode = settings.trailing_mode === 'eod'
  // Where the trailing floor stops: the starting balance, or start + an offset (Apex: +$100).
  const lockAt = start + (settings.trailing_lock_offset ?? 0)

  // Walk the equity curve once: cumulative P&L, running high-water mark, and the
  // trailing floor (which only ever ratchets up, never down). A breach is permanent:
  // prop firms fail the account the moment equity touches the floor, so a later
  // recovery must NOT clear the flag — check every point, not just the final balance.
  //
  // Intraday mode (Apex/Topstep): the HWM ratchets after every closed trade.
  // EOD mode (Lucid): the HWM only ratchets once a trading day is fully closed out —
  // an intraday run-up isn't "locked in" until that day's close, so trades placed
  // later the same day are still measured against the PRIOR day's floor.
  let equity = start
  let hwm = start
  let breached = false
  let pendingDayClose: number | null = null // this trading day's running equity, not yet folded into hwm (eod only)
  let lastTradingDay: string | null = null
  const equityCurve: EquityPoint[] = []
  for (const step of sorted) {
    if (step.kind === 'payout') {
      equity -= step.p.amount
      paidOut += step.p.amount
      // Deliberately leaves pendingDayClose alone: lowering it to the post-payout
      // equity would stop that day's trading gains from ever ratcheting the HWM,
      // understating the floor (a bigger cushion than the firm actually allows).
      const last = equityCurve[equityCurve.length - 1]
      if (last) equityCurve.push({ date: step.p.date, equity: round2(equity), floor: last.floor })
      continue
    }
    const t = step.t
    const td = tradingDate(t.date, t.time)
    if (eodMode && lastTradingDay !== null && td !== lastTradingDay && pendingDayClose !== null) {
      hwm = Math.max(hwm, pendingDayClose)
      pendingDayClose = null
    }
    // Intraday firms trail UNREALIZED extremes: the journaled MFE ratchets the HWM
    // as if the peak had been marked live, and the MAE dip can breach the floor even
    // when the trade ultimately closed green. EOD firms only look at closes, so this
    // block is intraday-only. MAE/MFE don't say which came first inside the trade, so
    // the dip is checked against the PRE-trade floor (exact when the dip came first;
    // a rip-then-giveback that crosses the newly-ratcheted floor is still caught by
    // the realized close check below) — this avoids fabricating an account-failure
    // banner from an ambiguous intra-trade path.
    if (!eodMode) {
      const exc = unrealizedExcursions(t)
      if (exc) {
        if (trailing !== null && exc.adv > 0) {
          const raw = hwm - trailing
          const f = settings.trailing_locks_at_initial ? Math.min(raw, lockAt) : raw
          if (equity - exc.adv <= f) breached = true
        }
        hwm = Math.max(hwm, equity + exc.fav)
      }
    }
    equity += t.net_pnl ?? 0
    if (eodMode) pendingDayClose = equity
    else hwm = Math.max(hwm, equity)
    let floor: number | null = null
    if (trailing !== null) {
      const raw = hwm - trailing
      floor = settings.trailing_locks_at_initial ? Math.min(raw, lockAt) : raw
      if (equity <= floor) breached = true
    }
    equityCurve.push({
      // Trading day, not the raw calendar date — a Sunday-evening Globex trade should
      // plot under Monday (matching the trading-day bucket the HWM/floor math above
      // actually uses for it), not get mislabeled a day early on the chart.
      date: td,
      equity: round2(equity),
      floor: floor === null ? null : round2(floor),
    })
    lastTradingDay = td
  }

  // EOD mode: fold the final trading day's close into the HWM — but only if that
  // day has actually ENDED. A day still equal to the current trading day hasn't
  // closed yet (today's run-up isn't locked in), so its pendingDayClose stays
  // pending. Without this, a prop firm's EOD recalc from days/weeks ago never
  // reaches the floor, understating how tight the real cushion is.
  if (eodMode && pendingDayClose !== null && lastTradingDay !== null && lastTradingDay !== currentTradingDate(now)) {
    hwm = Math.max(hwm, pendingDayClose)
  }

  const totalPnl = equity - start + paidOut
  const balance = equity

  // Trailing floor at the present moment.
  let drawdownFloor = start - (trailing ?? 0)
  let trailingLocked = false
  if (trailing !== null) {
    const raw = hwm - trailing
    if (settings.trailing_locks_at_initial) {
      drawdownFloor = Math.min(raw, lockAt)
      trailingLocked = raw >= lockAt
    } else {
      drawdownFloor = raw
    }
  }
  const cushion = balance - drawdownFloor
  const cushionPct = trailing ? cushion / trailing : 1

  // Daily loss limit / profit target for the current TRADING day (rolls over at 6pm,
  // not local midnight) — a Sunday-evening Globex loss counts toward Monday's limit.
  const today = currentTradingDate(now)
  const todayPnl = trades.filter(t => tradingDate(t.date, t.time) === today).reduce((s, t) => s + (t.net_pnl ?? 0), 0)
  const dll = settings.daily_loss_limit && settings.daily_loss_limit > 0 ? settings.daily_loss_limit : null
  const dpt = settings.daily_profit_target && settings.daily_profit_target > 0 ? settings.daily_profit_target : null

  const dailyLossUsedPct = dll !== null ? Math.max(0, -todayPnl) / dll : null
  // Distance to the breach condition (todayPnl <= -dll). When the day is green this
  // exceeds the limit itself — you can give back today's gain plus the full limit.
  const dailyLossRemaining = dll !== null ? Math.max(0, dll + todayPnl) : null

  return {
    startingBalance: start,
    totalPnl: round2(totalPnl),
    totalPayouts: round2(paidOut),
    balance: round2(balance),

    hasTrailing: trailing !== null,
    highWaterMark: round2(hwm),
    drawdownFloor: round2(drawdownFloor),
    cushion: round2(cushion),
    cushionPct,
    trailingLocked,
    trailingBreached: breached,

    hasDailyLimit: dll !== null,
    todayPnl: round2(todayPnl),
    dailyLossLimit: dll,
    dailyLossRemaining: dailyLossRemaining === null ? null : round2(dailyLossRemaining),
    dailyLossUsedPct,
    dailyLimitBreached: dll !== null && todayPnl <= -dll,
    hasProfitTarget: dpt !== null,
    dailyProfitTarget: dpt,
    dailyProfitHit: dpt !== null && todayPnl >= dpt,

    equityCurve,
  }
}

// The most one trade may lose: `risk_per_trade_pct` of the account in dollars, or the
// Trading Plan's max loss per trade (lib/planRules maxLossOn) when that's lower.
export function tradeRiskLimit(balance: number, riskPct: number, maxLoss: number | null = null): { dollars: number; fromPlan: boolean } {
  const pct = balance * (riskPct / 100)
  return maxLoss !== null && maxLoss < pct ? { dollars: maxLoss, fromPlan: true } : { dollars: pct, fromPlan: false }
}

// Position sizing: how many contracts fit that limit, given a stop distance in price
// points and the contract's dollar-per-point value.
export interface PositionSize {
  riskDollars: number     // the limit: the most this trade may lose
  stopPoints: number
  riskPerContract: number
  contracts: number       // capped by max_contracts, floored to whole contracts
  atRisk: number          // what those contracts lose at the stop, before fees
  uncappedContracts: number
  cappedByMax: boolean
}

export function computePositionSize(
  settings: { balance: number; maxContracts?: number | null; riskPct: number; maxLoss?: number | null },
  entryPrice: number,
  stopPrice: number,
  pointValue: number,
  maxContracts: number | null = null,
  riskPct: number | null = null,
): PositionSize | null {
  const balance = settings.balance
  const pct = riskPct ?? settings.riskPct
  const stopPoints = Math.abs(entryPrice - stopPrice)
  const pv = pointValue || 1
  if (!Number.isFinite(stopPoints) || stopPoints <= 0 || !Number.isFinite(balance) || balance <= 0) return null
  const riskDollars = tradeRiskLimit(balance, pct, settings.maxLoss ?? null).dollars
  const riskPerContract = stopPoints * pv
  if (riskPerContract <= 0) return null
  const uncapped = Math.floor(riskDollars / riskPerContract)
  // Cap can come from the positional arg or the settings object's maxContracts field.
  // Floor BEFORE the positivity check — flooring after it turns any max in (0, 1),
  // e.g. a stray 0.5, into a cap of 0 contracts instead of "no cap below 1".
  const effMax = maxContracts ?? settings.maxContracts ?? null
  const flooredMax = effMax != null ? Math.floor(effMax) : null
  const cap = flooredMax && flooredMax > 0 ? flooredMax : null
  const contracts = cap !== null ? Math.min(uncapped, cap) : uncapped
  return {
    riskDollars: round2(riskDollars),
    stopPoints: round2(stopPoints),
    riskPerContract: round2(riskPerContract),
    contracts,
    atRisk: round2(contracts * riskPerContract),
    uncappedContracts: uncapped,
    cappedByMax: cap !== null && uncapped > cap,
  }
}

// ---------------------------------------------------------------------------
// Execution analytics — Maximum Adverse / Favorable Excursion and exit efficiency.
// ---------------------------------------------------------------------------
export interface ExecutionTrade {
  side: string
  entry_price: number
  exit_price: number
  exit_qty: number
  point_value: number
  net_pnl: number
  gross_pnl: number
  fees: number
  mae_price: number | null
  mfe_price: number | null
}

export interface ExecutionStats {
  count: number          // trades with MAE/MFE data
  avgMae: number         // avg adverse excursion in dollars (positive number)
  avgMfe: number         // avg favorable excursion in dollars (positive number)
  avgCaptured: number    // avg captured gross move in dollars
  exitEfficiency: number | null // captured / MFE, 0..1 (how much of the best move was kept)
  edgeRatio: number | null      // avg MFE / avg MAE (>1 means setups go more for than against)
  perTrade: ExecutionPoint[]
}

export interface ExecutionPoint {
  mae: number        // adverse excursion $ (>= 0)
  mfe: number        // favorable excursion $ (>= 0)
  captured: number   // gross $ kept (can be negative)
  efficiency: number | null // captured / mfe
  win: boolean
}

// Dollar excursion from a price extreme. Direction-aware: for a long, adverse means
// price below entry; for a short, adverse means price above entry.
export function maeDollars(t: ExecutionTrade): number | null {
  if (t.mae_price == null) return null
  const qty = t.exit_qty || 1
  const pv = t.point_value || 1
  const adverse = t.side === 'long' ? t.entry_price - t.mae_price : t.mae_price - t.entry_price
  return Math.max(0, adverse) * qty * pv
}

export function mfeDollars(t: ExecutionTrade): number | null {
  if (t.mfe_price == null) return null
  const qty = t.exit_qty || 1
  const pv = t.point_value || 1
  const favorable = t.side === 'long' ? t.mfe_price - t.entry_price : t.entry_price - t.mfe_price
  return Math.max(0, favorable) * qty * pv
}

export function computeExecutionStats(trades: ExecutionTrade[]): ExecutionStats {
  const perTrade: ExecutionPoint[] = []
  for (const t of trades) {
    const mae = maeDollars(t)
    const mfe = mfeDollars(t)
    if (mae === null && mfe === null) continue
    const captured = t.gross_pnl ?? 0
    perTrade.push({
      mae: mae ?? 0,
      mfe: mfe ?? 0,
      captured,
      efficiency: mfe && mfe > 0 ? Math.max(0, Math.min(captured / mfe, 1)) : null,
      win: (t.net_pnl ?? 0) > 0,
    })
  }
  const count = perTrade.length
  if (count === 0) {
    return { count: 0, avgMae: 0, avgMfe: 0, avgCaptured: 0, exitEfficiency: null, edgeRatio: null, perTrade }
  }
  const avgMae = perTrade.reduce((s, p) => s + p.mae, 0) / count
  const avgMfe = perTrade.reduce((s, p) => s + p.mfe, 0) / count
  const avgCaptured = perTrade.reduce((s, p) => s + p.captured, 0) / count
  const effs = perTrade.map(p => p.efficiency).filter((e): e is number => e !== null)
  const exitEfficiency = effs.length ? effs.reduce((s, e) => s + e, 0) / effs.length : null
  return {
    count,
    avgMae: round2(avgMae),
    avgMfe: round2(avgMfe),
    avgCaptured: round2(avgCaptured),
    exitEfficiency,
    edgeRatio: avgMae > 0 ? avgMfe / avgMae : null,
    perTrade,
  }
}

// Commission / slippage drag — fees as a share of gross P&L and per contract.
export interface CommissionDrag {
  totalFees: number
  grossPnl: number
  netPnl: number
  dragPct: number | null // fees / |gross|, 0..1+
  feesPerContract: number | null
  contracts: number
}

export function computeCommissionDrag(trades: ExecutionTrade[]): CommissionDrag {
  let totalFees = 0, grossPnl = 0, netPnl = 0, contracts = 0
  for (const t of trades) {
    totalFees += t.fees ?? 0
    grossPnl += t.gross_pnl ?? 0
    netPnl += t.net_pnl ?? 0
    contracts += t.exit_qty || 0
  }
  const absGross = Math.abs(grossPnl)
  return {
    totalFees: round2(totalFees),
    grossPnl: round2(grossPnl),
    netPnl: round2(netPnl),
    dragPct: absGross > 0 ? totalFees / absGross : null,
    feesPerContract: contracts > 0 ? round2(totalFees / contracts) : null,
    contracts,
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
