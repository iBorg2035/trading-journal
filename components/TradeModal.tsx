'use client'

import { useEffect, useId, useRef, useState } from 'react'
import NotesField from '@/components/NotesField'
import { SESSIONS, sessionFor, sessionHours } from '@/lib/sessions'
import { EDGES } from '@/lib/edges'
import { uploadProblem } from '@/lib/screenshotUrls'
import { MISTAKES, REVIEW_MIGRATION, mistakeLabel, SUGGESTION_REASON } from '@/lib/mistakes'
import { RATING_HINTS, RATING_MIGRATION } from '@/lib/rating'
import { isRecorded, pretradeToSave } from '@/lib/pretrade'
import { X, Trash2, AlertTriangle, Upload, Image as ImageIcon } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { computePositionSize, localISO, FUTURES_POINT_VALUES, tradingDate, currentTradingDate } from '@/lib/risk'
import { loadPlanRules, maxLossOn, type PlanRules } from '@/lib/planRules'
import { usd } from '@/lib/format'
import { isOpenTrade, type AssetType, type OptionType, type Side, type Emotion, type TradeFormData, type Trade, type Account, type JournalScreenshot } from '@/lib/types'

const MAX_SHOT_BYTES = 10 * 1024 * 1024 // mirror of the storage bucket limit

// Thumbnail for an already-uploaded trade screenshot (edit mode) — signs its own URL.
function TradeShotThumb({ shot, onDelete }: { shot: JournalScreenshot; onDelete: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    const supabase = createClient()
    supabase.storage.from('journal-screenshots').createSignedUrl(shot.storage_path, 3600).then(({ data }) => {
      if (active && data?.signedUrl) setUrl(data.signedUrl)
    })
    return () => { active = false }
  }, [shot.storage_path])
  return (
    <div className="relative group h-16 w-24 rounded overflow-hidden shrink-0" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={shot.filename} className="w-full h-full object-cover cursor-pointer" onClick={() => window.open(url, '_blank')} />
      ) : (
        <div className="w-full h-full flex items-center justify-center"><ImageIcon size={14} style={{ color: 'var(--text-muted)' }} /></div>
      )}
      <button onClick={e => { e.stopPropagation(); onDelete() }} aria-label="Delete screenshot"
        className="absolute top-0.5 right-0.5 p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity"
        style={{ background: 'rgba(0,0,0,0.7)' }}>
        <Trash2 size={11} style={{ color: 'var(--red)' }} />
      </button>
    </div>
  )
}

// Thumbnail for a file staged before the trade exists (create mode).
function PendingShotThumb({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [url] = useState(() => URL.createObjectURL(file))
  useEffect(() => () => URL.revokeObjectURL(url), [url])
  return (
    <div className="relative group h-16 w-24 rounded overflow-hidden shrink-0" style={{ background: 'var(--bg)', border: '1px dashed var(--border)' }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={file.name} className="w-full h-full object-cover" />
      <button onClick={onRemove} aria-label="Remove screenshot"
        className="absolute top-0.5 right-0.5 p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity"
        style={{ background: 'rgba(0,0,0,0.7)' }}>
        <Trash2 size={11} style={{ color: 'var(--red)' }} />
      </button>
    </div>
  )
}

interface Props {
  onClose: () => void
  onSaved?: () => void
  trade?: Trade
  onDeleted?: () => void
  // Mistake keys the trade's order suggests (lib/behavior suggestMistakes) — shown as
  // one-click additions, never applied on their own.
  suggestedMistakes?: string[]
}

const ASSET_TYPES: AssetType[] = ['options', 'futures', 'stocks', 'crypto', 'bets']
const EMOTIONS: { value: Emotion; label: string }[] = [
  { value: 'great', label: '😄' },
  { value: 'good', label: '🙂' },
  { value: 'neutral', label: '😐' },
  { value: 'bad', label: '😔' },
  { value: 'terrible', label: '😣' },
]

// Common futures point values — shared with the CSV importer via lib/risk.
const FUTURES_PRESETS = FUTURES_POINT_VALUES

function defaultForm(trade?: Trade): TradeFormData {
  if (trade) {
    return {
      date: trade.date,
      time: trade.time ?? '',
      symbol: trade.symbol,
      asset_type: trade.asset_type,
      side: trade.side,
      option_type: trade.option_type ?? 'call',
      strike: trade.strike != null ? String(trade.strike) : '',
      expiration: trade.expiration ?? '',
      entry_price: String(trade.entry_price),
      entry_qty: String(trade.entry_qty),
      // NULL exit = open position; String(null) would render the literal "null".
      exit_price: trade.exit_price != null ? String(trade.exit_price) : '',
      exit_qty: trade.exit_qty != null ? String(trade.exit_qty) : String(trade.entry_qty),
      fees: String(trade.fees),
      point_value: String(trade.point_value ?? 1),
      stop_loss: trade.stop_loss != null ? String(trade.stop_loss) : '',
      take_profit: trade.take_profit != null ? String(trade.take_profit) : '',
      mae_price: trade.mae_price != null ? String(trade.mae_price) : '',
      mfe_price: trade.mfe_price != null ? String(trade.mfe_price) : '',
      exit_time: trade.exit_time ?? '',
      session: trade.session ?? '',
      setup_tags: trade.setup_tags ?? '',
      edges: trade.edges ?? [],
      pretrade: trade.pretrade ?? [],
      account_id: trade.account_id ?? '',
      strategy: trade.strategy ?? '',
      emotion: trade.emotion ?? '',
      exit_reason: trade.exit_reason ?? '',
      playbook: trade.playbook ?? '',
      notes: trade.notes ?? '',
      mistakes: trade.mistakes ?? [],
      followed_plan: trade.followed_plan == null ? '' : trade.followed_plan ? 'yes' : 'no',
      reviewed: trade.reviewed ?? false,
      rating: trade.rating ?? null,
    }
  }
  const now = new Date()
  // Use LOCAL date components — toISOString() returns UTC, which rolls to tomorrow
  // for US traders logging evening sessions, saving trades under the wrong calendar day.
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  return {
    date: localDate,
    time: now.toTimeString().slice(0, 5),
    symbol: 'MNQ', // primary instrument — chips beside the field switch in one click
    asset_type: 'futures',
    side: 'long',
    option_type: 'call',
    strike: '',
    expiration: '',
    entry_price: '',
    entry_qty: '1',
    exit_price: '',
    exit_qty: '1',
    fees: '0',
    point_value: '2', // matches the MNQ default symbol
    stop_loss: '',
    take_profit: '',
    mae_price: '',
    mfe_price: '',
    exit_time: '',
    session: sessionFor(now.toTimeString().slice(0, 5), localDate),
    setup_tags: '',
    edges: [],
    pretrade: [],
    account_id: '',
    strategy: '',
    emotion: '',
    exit_reason: '',
    playbook: '',
    notes: '',
    mistakes: [],
    followed_plan: '',
    reviewed: false,
    rating: null,
  }
}

function computePnl(form: TradeFormData) {
  const entry = parseFloat(form.entry_price) || 0
  const exit = parseFloat(form.exit_price) || 0
  const qty = parseFloat(form.exit_qty) || 1
  const pv = parseFloat(form.point_value) || 1
  const fees = parseFloat(form.fees) || 0
  const gross = form.side === 'long'
    ? (exit - entry) * qty * pv
    : (entry - exit) * qty * pv
  return { gross: parseFloat(gross.toFixed(2)), net: parseFloat((gross - fees).toFixed(2)) }
}

export default function TradeModal({ onClose, onSaved, trade, onDeleted, suggestedMistakes }: Props) {
  const [form, setForm] = useState<TradeFormData>(defaultForm(trade))
  // Open position = journaled at entry, no exit yet (NULL exit/P&L in the DB).
  // Closing later is just editing the trade and unticking this.
  const [positionOpen, setPositionOpen] = useState(trade ? isOpenTrade(trade) : false)
  // Trade screenshots: staged Files before the trade exists (create), uploaded rows
  // once it does (edit). Uploading at entry ties the chart to THIS trade instead of
  // dumping it in the day-level journal gallery.
  const [pendingShots, setPendingShots] = useState<File[]>([])
  const [shots, setShots] = useState<JournalScreenshot[]>([])
  // Vocabulary harvested from past trades — powers tag chips + strategy dropdown.
  const [knownTags, setKnownTags] = useState<string[]>([])
  const [knownStrategies, setKnownStrategies] = useState<string[]>([])
  const [shotError, setShotError] = useState('')
  const [uploadingShot, setUploadingShot] = useState(false)
  const shotInputRef = useRef<HTMLInputElement>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')
  const [accounts, setAccounts] = useState<Account[]>([])
  // Today's trading-day trades across ALL accounts; the daily-limit math below
  // filters to the account chosen in the form.
  const [todaysTrades, setTodaysTrades] = useState<{ id: string; net_pnl: number | null; account_id: string | null }[]>([])
  const [planRules, setPlanRules] = useState<PlanRules | null>(null) // the size suggestion respects its max loss
  const [riskDataFailed, setRiskDataFailed] = useState(false)
  // Remember a manually entered futures point value so brushing the asset-type tabs
  // doesn't silently reset it to 1 (which corrupts P&L by orders of magnitude).
  const lastFuturesPv = useRef<string | null>(null)
  const supabase = createClient()
  const isEditing = !!trade

  // Pull the risk profile + today's realized P&L so we can size positions and warn
  // when this trade would breach the daily loss limit.
  useEffect(() => {
    let active = true
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user || !active) return
      // The current TRADING day rolls over at 6pm, not local midnight — a Sunday
      // evening Globex trade (dated Sunday) counts toward Monday's daily limit. Fetch
      // both calendar dates that could contain trades for today's trading day.
      const now = new Date()
      const todayCal = localISO(now)
      const yesterdayCal = localISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
      const tradingToday = currentTradingDate(now)
      const [{ data: acct, error: acctErr }, { data: todays, error: todaysErr }, { data: vocab }, { data: checkItems }, plan] = await Promise.all([
        supabase.from('accounts').select('*').eq('user_id', user.id).order('sort_order'),
        supabase.from('trades').select('id, date, time, net_pnl, account_id').eq('user_id', user.id).in('date', [yesterdayCal, todayCal]),
        // Recent tag/strategy vocabulary — anything used on a saved trade becomes a
        // suggestion, so the taxonomy stays consistent without a separate list to manage.
        supabase.from('trades').select('setup_tags, strategy').eq('user_id', user.id).order('date', { ascending: false }).limit(1000),
        supabase.from('pretrade_checks').select('id, name').eq('user_id', user.id).order('sort_order'),
        loadPlanRules(supabase, user.id),
      ])
      if (!active) return
      // A failed fetch silently disables the circuit breaker + position sizer —
      // surface it instead of letting the trader believe there's nothing to warn about.
      if (acctErr || todaysErr || plan.error) setRiskDataFailed(true)
      setPlanRules(plan.rules)
      if (acct) {
        setAccounts(acct)
        // One active account: preselect it. Several: leave it blank so the account is
        // always an explicit choice (a wrong default silently corrupts that account's
        // drawdown/daily-limit tracking).
        const active = acct.filter(a => a.status === 'active')
        if (active.length === 1) setForm(f => (f.account_id ? f : { ...f, account_id: active[0].id }))
      }
      // Pre-trade checklist from the Trading Plan. A trade that already has a recorded
      // snapshot (a box ticked) keeps it: what was true when it was logged. Otherwise,
      // including an old snapshot nobody ticked, start from the current list, unticked.
      if (checkItems && checkItems.length > 0) {
        setForm(f => (isRecorded(f.pretrade) ? f : { ...f, pretrade: checkItems.map(c => ({ id: c.id, name: c.name, checked: false })) }))
      }
      setTodaysTrades((todays ?? [])
        .filter(r => !trade || r.id !== trade.id) // exclude the trade being edited
        .filter(r => tradingDate(r.date, r.time) === tradingToday))
      // Rank by frequency; dedupe case-insensitively keeping the MOST-USED casing
      // (analytics group by exact string, so surfacing ONE canonical spelling
      // matters). Tracks every casing's own count so one fresh typo can't outrank
      // dozens of prior uses of the correct spelling — `vocab` is ordered newest
      // first, so picking "whichever we saw first" would do exactly that.
      if (vocab) {
        const tagCasings = new Map<string, Map<string, number>>()
        const stratCasings = new Map<string, Map<string, number>>()
        const bump = (m: Map<string, Map<string, number>>, exact: string) => {
          const k = exact.toLowerCase()
          const casings = m.get(k) ?? new Map<string, number>()
          casings.set(exact, (casings.get(exact) ?? 0) + 1)
          m.set(k, casings)
        }
        for (const row of vocab) {
          for (const raw of (row.setup_tags ?? '').split(',')) {
            const t = raw.trim()
            if (t) bump(tagCasings, t)
          }
          const s = (row.strategy ?? '').trim()
          if (s) bump(stratCasings, s)
        }
        const byFreq = (m: Map<string, Map<string, number>>) =>
          [...m.values()]
            .map(casings => {
              let display = '', best = -1, total = 0
              for (const [casing, n] of casings) {
                total += n
                if (n > best) { best = n; display = casing }
              }
              return { display, total }
            })
            .sort((a, b) => b.total - a.total)
            .map(v => v.display)
        setKnownTags(byFreq(tagCasings))
        setKnownStrategies(byFreq(stratCasings))
      }
    })()
    return () => { active = false }
  }, [supabase, trade])

  // Existing screenshots for the trade being edited.
  useEffect(() => {
    if (!trade) return
    let active = true
    ;(async () => {
      const { data } = await supabase
        .from('journal_screenshots')
        .select('*')
        .eq('trade_id', trade.id)
        .order('created_at', { ascending: true })
      if (active && data) setShots(data)
    })()
    return () => { active = false }
  }, [supabase, trade])

  function validShotFile(file: File): string | null {
    if (!file.type.startsWith('image/')) return 'Only image files can be attached'
    if (file.size > MAX_SHOT_BYTES) return 'Image is too large (max 10 MB)'
    return null
  }

  // Upload one screenshot for an EXISTING trade (edit mode / post-insert).
  async function uploadShotForTrade(file: File, tradeId: string, userId: string, date: string): Promise<JournalScreenshot | { problem: string }> {
    const ext = file.name.split('.').pop() || 'png'
    const path = `${userId}/${date}/${crypto.randomUUID()}.${ext}`
    const { error: upErr } = await supabase.storage.from('journal-screenshots').upload(path, file, { contentType: file.type })
    if (upErr) return { problem: uploadProblem(upErr.message) }
    const { data, error: dbErr } = await supabase
      .from('journal_screenshots')
      .insert({ user_id: userId, trade_id: tradeId, journal_entry_id: null, date, storage_path: path, filename: file.name })
      .select()
      .single()
    if (dbErr || !data) {
      await supabase.storage.from('journal-screenshots').remove([path])
      return { problem: uploadProblem('') }
    }
    return data
  }

  async function handleShotFiles(files: FileList | File[]) {
    setShotError('')
    for (const file of Array.from(files)) {
      const bad = validShotFile(file)
      if (bad) { setShotError(bad); continue }
      if (!trade) {
        // Trade doesn't exist yet — stage the file; it uploads on Save.
        setPendingShots(prev => [...prev, file])
        continue
      }
      setUploadingShot(true)
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setShotError('Not authenticated'); setUploadingShot(false); return }
      // trade.date (persisted), not form.date (may be an unsaved edit) — the
      // upload commits immediately even if the user then hits Cancel, so filing it
      // under a date that was never actually saved would misfile it in the day-level
      // gallery with no trade to find it under.
      const row = await uploadShotForTrade(file, trade.id, user.id, trade.date)
      if ('problem' in row) setShotError(row.problem)
      else setShots(prev => [...prev, row])
      setUploadingShot(false)
    }
  }

  async function deleteShot(shot: JournalScreenshot) {
    // DB row first: if the DB delete fails, the storage object survives and the
    // thumbnail keeps working. Deleting storage first and having the DB delete fail
    // leaves a row pointing at a dead path — permanently broken in the UI.
    const { error: dErr } = await supabase.from('journal_screenshots').delete().eq('id', shot.id)
    if (dErr) { setShotError('Could not delete screenshot'); return }
    const { error: sErr } = await supabase.storage.from('journal-screenshots').remove([shot.storage_path])
    if (sErr) { setShotError('Screenshot removed, but the file may still be using storage space'); }
    setShots(prev => prev.filter(s => s.id !== shot.id))
  }

  function set(field: keyof TradeFormData, value: string) {
    setForm(f => {
      const next = { ...f, [field]: value }
      // Entry time decides the session (ET); pick another button to override.
      if (field === 'time') next.session = sessionFor(value, f.date)
      if (field === 'date' && f.session === sessionFor(f.time, f.date)) next.session = sessionFor(f.time, value)
      // Auto-fill point value for known futures symbols
      if (field === 'symbol' && next.asset_type === 'futures') {
        const preset = FUTURES_PRESETS[value.toUpperCase()]
        if (preset) next.point_value = String(preset)
      }
      if (field === 'asset_type' && value !== f.asset_type) {
        if (f.asset_type === 'futures') lastFuturesPv.current = f.point_value
        if (value === 'futures') {
          const preset = FUTURES_PRESETS[next.symbol.toUpperCase()]
          next.point_value = preset ? String(preset) : (lastFuturesPv.current ?? f.point_value)
        } else if (value === 'options') {
          // Equity options settle 100 shares per contract — a multiplier of 1 would
          // understate P&L 100x and poison every downstream analytic.
          next.point_value = '100'
        } else {
          next.point_value = '1'
        }
      }
      return next
    })
  }

  const preview = computePnl(form)
  // Only trust the preview once BOTH legs parse — computePnl coerces a blank exit to 0,
  // which fabricates a huge fake loss mid-typing and cry-wolfs the loss-limit banner.
  // An open position has no realized P&L at all.
  const previewValid = !positionOpen && Number.isFinite(parseFloat(form.entry_price)) && Number.isFinite(parseFloat(form.exit_price))

  // Position sizing off the configured risk profile (sized on starting balance,
  // standard for prop accounts where you don't compound an eval), and never for more
  // than the Trading Plan's max loss per trade.
  const account = accounts.find(a => a.id === form.account_id) ?? null
  const todayPnlPrior = todaysTrades.filter(r => r.account_id === form.account_id).reduce((s, r) => s + (r.net_pnl ?? 0), 0)
  const posSize = account && !riskDataFailed
    ? computePositionSize(
        { balance: account.starting_balance, riskPct: account.risk_per_trade_pct, maxLoss: maxLossOn(planRules, tradingDate(form.date, form.time || null)) },
        parseFloat(form.entry_price), parseFloat(form.stop_loss), parseFloat(form.point_value) || 1,
        account.max_contracts, account.risk_per_trade_pct,
      )
    : null

  // Daily loss-limit circuit breaker — only relevant when this trade is dated today.
  const dll = account?.daily_loss_limit && account.daily_loss_limit > 0 ? account.daily_loss_limit : null
  const isTodayTrade = tradingDate(form.date, form.time || null) === currentTradingDate(new Date())
  const projectedToday = todayPnlPrior + (previewValid ? preview.net : 0)
  const priorBreach = dll !== null && todayPnlPrior <= -dll
  const wouldBreach = dll !== null && previewValid && projectedToday <= -dll

  async function handleSave() {
    if (deleting) return
    if (!form.symbol.trim()) { setError('Symbol is required'); return }
    if (accounts.length > 0 && !form.account_id) { setError('Choose the account this trade was on'); return }
    // Validate prices/qty instead of silently coercing blanks to 0 (which fabricates a
    // huge fake loss when exit is left empty and corrupts every downstream analytic).
    const entryPrice = parseFloat(form.entry_price)
    const exitPrice = parseFloat(form.exit_price)
    const entryQty = parseFloat(form.entry_qty)
    const exitQty = parseFloat(form.exit_qty)
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) { setError('Entry price is required and must be greater than 0'); return }
    if (!positionOpen && !Number.isFinite(exitPrice)) { setError('Exit price is required — or tick "Position still open"'); return }
    // Fractional sizes are legitimate for crypto/fractional shares; contracts must be whole.
    if (!Number.isFinite(entryQty) || entryQty <= 0) { setError('Entry quantity must be greater than 0'); return }
    if (!positionOpen && (!Number.isFinite(exitQty) || exitQty <= 0)) { setError('Exit quantity must be greater than 0'); return }
    if ((form.asset_type === 'futures' || form.asset_type === 'options') && (!Number.isInteger(entryQty) || (!positionOpen && !Number.isInteger(exitQty)))) {
      setError('Contract quantity must be a whole number'); return
    }
    // Partial scale-in/out is not representable in the single-leg model; require a matched round-trip.
    if (!positionOpen && entryQty !== exitQty) { setError('Entry and exit quantity must match for a closed trade'); return }
    // Fees: blank means 0, but a typed value must parse and be non-negative — a fat-fingered
    // minus sign would silently ADD phantom profit to net P&L.
    if (form.fees.trim() !== '') {
      const feesNum = parseFloat(form.fees)
      if (!Number.isFinite(feesNum)) { setError('Fees must be a number'); return }
      if (feesNum < 0) { setError('Fees must be 0 or greater'); return }
    }
    // Same-day exit before entry produces negative durations and a garbled intraday
    // equity sequence; overnight holds are the legitimate exception.
    if (!positionOpen && form.time && form.exit_time && form.time < '18:00' && form.exit_time < form.time) {
      setError('Exit time is before entry time — only an entry from 18:00 ET on (Asia) can run past midnight'); return
    }
    // MAE/MFE are PRICES reached, not points/dollars. A points value typed here (e.g.
    // "20" on a 24,600 entry) computes a five-figure fake excursion that wrecks the
    // Execution Quality stats — catch wrong-side and implausible-magnitude input.
    const maeNum = form.mae_price.trim() !== '' ? parseFloat(form.mae_price) : null
    const mfeNum = form.mfe_price.trim() !== '' ? parseFloat(form.mfe_price) : null
    const isLong = form.side === 'long'
    // Magnitude check is futures-only: index futures never move 25% in a session, so a
    // gap that size means points were typed where a price belongs. (Options premiums
    // legitimately swing that much, so they're exempt.) Wrong-side values are allowed —
    // "worst price" on the winning side of entry just means the trade never went
    // against you, and the analytics clamp that to $0 adverse.
    if (maeNum != null && Number.isFinite(maeNum) && form.asset_type === 'futures' && entryPrice > 0
        && Math.abs(entryPrice - maeNum) / entryPrice > 0.25) {
      const suggested = isLong ? entryPrice - maeNum : entryPrice + maeNum
      setError(`MAE of ${maeNum} looks like points, not a price — enter the worst PRICE reached (did you mean ${suggested.toFixed(2)}?)`); return
    }
    if (mfeNum != null && Number.isFinite(mfeNum) && form.asset_type === 'futures' && entryPrice > 0
        && Math.abs(mfeNum - entryPrice) / entryPrice > 0.25) {
      const suggested = isLong ? entryPrice + mfeNum : entryPrice - mfeNum
      setError(`MFE of ${mfeNum} looks like points, not a price — enter the best PRICE reached (did you mean ${suggested.toFixed(2)}?)`); return
    }
    setSaving(true)
    setError('')
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setError('Not authenticated'); setSaving(false); return }

    const { gross, net } = computePnl(form)

    const payload: Record<string, unknown> = {
      user_id: user.id,
      date: form.date,
      time: form.time || null,
      symbol: form.symbol.toUpperCase(),
      asset_type: form.asset_type,
      side: form.side,
      entry_price: parseFloat(form.entry_price) || 0,
      entry_qty: parseFloat(form.entry_qty) || 1,
      // Open position: NULL exit and NULL P&L so the row never counts toward
      // win rate / expectancy / drawdown until it actually closes.
      exit_price: positionOpen ? null : parseFloat(form.exit_price) || 0,
      exit_qty: positionOpen ? null : parseFloat(form.exit_qty) || 1,
      fees: parseFloat(form.fees) || 0,
      point_value: parseFloat(form.point_value) || 1,
      gross_pnl: positionOpen ? null : gross,
      net_pnl: positionOpen ? null : net,
      stop_loss: form.stop_loss.trim() !== '' && Number.isFinite(parseFloat(form.stop_loss)) ? parseFloat(form.stop_loss) : null,
      take_profit: form.take_profit.trim() !== '' && Number.isFinite(parseFloat(form.take_profit)) ? parseFloat(form.take_profit) : null,
      mae_price: form.mae_price.trim() !== '' && Number.isFinite(parseFloat(form.mae_price)) ? parseFloat(form.mae_price) : null,
      mfe_price: form.mfe_price.trim() !== '' && Number.isFinite(parseFloat(form.mfe_price)) ? parseFloat(form.mfe_price) : null,
      exit_time: positionOpen ? null : form.exit_time || null,
      session: form.session || null,
      // Normalize: trim each tag, drop empties (chip clicks leave a trailing comma).
      setup_tags: form.setup_tags.split(',').map(s => s.trim()).filter(Boolean).join(', ') || null,
      edges: form.edges,
      // Saved only once a box is ticked: an untouched list says nothing about the trade.
      pretrade: pretradeToSave(form.pretrade),
      account_id: form.account_id || null,
      strategy: form.strategy || null,
      emotion: form.emotion || null,
      exit_reason: form.exit_reason || null,
      playbook: form.playbook || null,
      notes: form.notes || null,
    }
    // Review fields go in the payload only when set now or set before (so they can be
    // cleared). Left untouched — always, for Grokbot and quick entries — they're
    // omitted, so trades keep saving even before the migration adding the columns runs.
    const followed = form.followed_plan === '' ? null : form.followed_plan === 'yes'
    if (form.mistakes.length > 0 || (trade?.mistakes?.length ?? 0) > 0) payload.mistakes = form.mistakes.length > 0 ? form.mistakes : null
    if (followed !== null || trade?.followed_plan != null) payload.followed_plan = followed
    if (form.reviewed || trade?.reviewed) payload.reviewed = form.reviewed
    if (form.rating != null || trade?.rating != null) payload.rating = form.rating
    if (form.asset_type === 'options') {
      payload.option_type = form.option_type
      payload.strike = parseFloat(form.strike) || null
      payload.expiration = form.expiration || null
    } else {
      // Explicitly clear on update — switching an options trade to another asset type
      // must not leave a stale strike/expiration on the row.
      payload.option_type = null
      payload.strike = null
      payload.expiration = null
    }

    let err
    let newTradeId: string | null = null
    if (isEditing) {
      const { error: e } = await supabase.from('trades').update(payload).eq('id', trade.id)
      err = e
    } else {
      const { data: ins, error: e } = await supabase.from('trades').insert(payload).select('id').single()
      err = e
      newTradeId = ins?.id ?? null
    }

    if (err) {
      const missingCol = /column|schema cache/i.test(err.message)
      const missingReviewCols = missingCol && /mistakes|followed_plan|reviewed/.test(err.message)
      const missingRating = missingCol && /rating/.test(err.message)
      setError(missingRating
        ? `The rating needs a one-time database update: run ${RATING_MIGRATION} in the Supabase SQL Editor. To save now, clear the rating.`
        : missingReviewCols
        ? `The Review fields need a one-time database update: run ${REVIEW_MIGRATION} in the Supabase SQL Editor. To save now, clear the Review section.`
        : err.message)
      setSaving(false)
      return
    }

    // Trade-tied screenshots carry their own `date` column (day-level journal views
    // filter by it) — if the trade's date just changed, they'd still point at the OLD
    // day, making them invisible everywhere (not grouped under the trade on its new
    // day, not shown as day-level shots on the old one either). Keep them in sync.
    if (isEditing && trade.date !== form.date && shots.length > 0) {
      await supabase.from('journal_screenshots').update({ date: form.date }).eq('trade_id', trade.id)
    }

    // Upload screenshots staged before the trade existed. The trade itself is saved
    // at this point, so a failed upload must not fail the save — report and move on.
    if (newTradeId && pendingShots.length > 0) {
      let failed = 0, why = ''
      for (const file of pendingShots) {
        const row = await uploadShotForTrade(file, newTradeId, user.id, form.date)
        if ('problem' in row) { failed++; why = row.problem }
      }
      if (failed > 0) {
        window.alert(`Trade saved, but ${failed} screenshot${failed > 1 ? 's' : ''} failed to upload (${why}). To attach ${failed > 1 ? 'them' : 'it'} again, edit the trade.`)
      }
    }

    setSaving(false)
    onSaved?.()
    onClose()
  }

  async function handleDelete() {
    if (!trade || saving) return
    setDeleting(true)
    const { error: err } = await supabase.from('trades').delete().eq('id', trade.id)
    setDeleting(false)
    if (err) { setError(err.message); return }
    onDeleted?.()
    onClose()
  }

  const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }
  const labelStyle = { color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase' as const, letterSpacing: '0.05em' }
  const sectionStyle = { borderTop: '1px solid var(--border)', paddingTop: 16, marginTop: 4 }

  // While a save/delete is in flight, dismissing the modal would unmount it before the
  // result lands — a failed insert would then be reported to nobody and the trade
  // silently lost. Block dismissal until the operation resolves.
  const titleId = useId()

  function safeClose() {
    if (!saving && !deleting) onClose()
  }

  // Escape closes from anywhere while open (it used to need focus inside the overlay),
  // still through the same in-flight guard as safeClose().
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving && !deleting) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [saving, deleting, onClose])

  function handleKeyDown(e: React.KeyboardEvent) {
    // Cmd/Ctrl+Enter saves (plain Enter is unsafe amid number inputs)
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !saving && !deleting) { handleSave() }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.7)' }} onClick={safeClose} onKeyDown={handleKeyDown}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative flex flex-col w-full max-w-lg max-h-[90vh] rounded-xl overflow-hidden" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }} onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
          <h2 id={titleId} className="font-semibold text-lg">{isEditing ? 'Edit Trade' : 'New Trade'}</h2>
          <button onClick={safeClose} aria-label="Close" className="p-1 rounded hover:opacity-70"><X size={18} /></button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 px-6 py-5 space-y-5">
          {/* Asset type tabs */}
          <div className="flex gap-1 p-1 rounded-lg" style={{ background: 'var(--bg)' }}>
            {ASSET_TYPES.map(t => (
              <button key={t} onClick={() => set('asset_type', t)}
                className="flex-1 py-1.5 rounded-md text-xs font-semibold uppercase tracking-wider transition-colors"
                style={{ background: form.asset_type === t ? 'var(--accent)' : 'transparent', color: form.asset_type === t ? '#000' : 'var(--text-muted)' }}>
                {t}
              </button>
            ))}
          </div>

          {/* Options type */}
          {form.asset_type === 'options' && (
            <div className="flex gap-1 p-1 rounded-lg" style={{ background: 'var(--bg)' }}>
              {(['call', 'put', 'spread'] as OptionType[]).map(t => (
                <button key={t} onClick={() => set('option_type', t)}
                  className="flex-1 py-1.5 rounded-md text-xs font-semibold uppercase tracking-wider transition-colors"
                  style={{ background: form.option_type === t ? 'var(--accent)' : 'transparent', color: form.option_type === t ? '#000' : 'var(--text-muted)' }}>
                  {t}
                </button>
              ))}
            </div>
          )}

          {/* Account — required; matched by the broker ID shown in Tradovate */}
          {accounts.length > 0 && (
            <div className="space-y-1">
              <label style={labelStyle} htmlFor="trade-account">Account</label>
              <select id="trade-account" name="account" value={form.account_id}
                onChange={e => setForm(f => ({ ...f, account_id: e.target.value }))}
                className="w-full px-3 py-2 text-sm" style={{ ...inputStyle, borderColor: form.account_id ? 'var(--border)' : 'var(--yellow)' }}>
                <option value="">Choose account…</option>
                {accounts.filter(a => a.status === 'active' || a.id === form.account_id).map(a => (
                  <option key={a.id} value={a.id}>
                    {a.name}{a.broker_account ? ` — ${a.broker_account}` : ''} ({a.kind}){a.status !== 'active' ? ` [${a.status}]` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Pre-trade checklist (managed on the Trading Plan page) */}
          {form.pretrade.length > 0 && (() => {
            const done = form.pretrade.filter(c => c.checked).length
            const all = done === form.pretrade.length
            return (
              <div className="rounded-lg p-3 space-y-2" style={{ background: 'var(--bg)', border: `1px solid ${all ? 'var(--green)' : 'var(--border)'}` }}>
                <div className="flex items-center justify-between">
                  <p style={labelStyle}>Pre-trade checklist</p>
                  <span className="text-xs font-semibold" style={{ color: all ? 'var(--green)' : 'var(--yellow)' }}>{done}/{form.pretrade.length}{all ? ' ✓' : ''}</span>
                </div>
                {form.pretrade.map(c => (
                  <label key={c.id} className="flex items-center gap-2 text-sm cursor-pointer select-none">
                    <input type="checkbox" checked={c.checked}
                      onChange={() => setForm(f => ({ ...f, pretrade: f.pretrade.map(x => x.id === c.id ? { ...x, checked: !x.checked } : x) }))} />
                    {c.name}
                  </label>
                ))}
                {!all && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Unticked items are recorded — Analytics compares trades that passed every check against ones that didn&apos;t.</p>}
                {done === 0 && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Nothing is saved until you tick at least one box.</p>}
              </div>
            )
          })()}

          {/* Contract */}
          <div className="space-y-3">
            <p style={labelStyle}>Contract</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label style={labelStyle}>Date</label>
                <input type="date" value={form.date} onChange={e => set('date', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
              <div className="space-y-1">
                <label style={labelStyle}>Entry Time</label>
                <input type="time" value={form.time} onChange={e => set('time', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label style={labelStyle}>Symbol</label>
                <input type="text" autoFocus value={form.symbol} onChange={e => set('symbol', e.target.value)} placeholder="e.g. MNQ, SPY" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                {/* One-click quick picks — set() auto-fills the matching $/point too */}
                <div className="flex gap-1 pt-1">
                  {(['MNQ', 'ES', 'GC', 'MGC'] as const).map(s => (
                    <button key={s} onClick={() => set('symbol', s)}
                      className="px-2 py-0.5 rounded-full text-xs font-semibold transition-colors"
                      style={{
                        background: form.symbol.toUpperCase() === s ? 'var(--accent)' : 'var(--bg)',
                        color: form.symbol.toUpperCase() === s ? '#000' : 'var(--text-muted)',
                        border: '1px solid var(--border)',
                      }}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <label style={labelStyle}>Exit Time</label>
                <input type="time" value={form.exit_time} onChange={e => set('exit_time', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
            </div>
            {/* Session */}
            <div className="space-y-1">
              <label style={labelStyle}>Session</label>
              <div className="flex flex-wrap gap-1">
                {SESSIONS.map(({ value, label }) => (
                  <button key={value} title={`${label} ${sessionHours(value, form.date)} ET`} onClick={() => set('session', form.session === value ? '' : value)}
                    className="flex-1 py-1.5 rounded-md text-xs font-semibold transition-colors"
                    style={{ background: form.session === value ? 'var(--accent)' : 'var(--bg)', color: form.session === value ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {form.asset_type === 'options' && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label style={labelStyle}>Strike</label>
                  <input type="number" value={form.strike} onChange={e => set('strike', e.target.value)} placeholder="450" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
                <div className="space-y-1">
                  <label style={labelStyle}>Expiration</label>
                  <input type="date" value={form.expiration} onChange={e => set('expiration', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
              </div>
            )}
          </div>

          {/* Side */}
          <div className="space-y-2" style={sectionStyle}>
            <p style={labelStyle}>Side</p>
            <div className="flex rounded-lg overflow-hidden" style={{ border: '1px solid var(--border)' }}>
              {(['long', 'short'] as Side[]).map(s => (
                <button key={s} onClick={() => set('side', s)}
                  className="flex-1 py-2.5 text-sm font-semibold uppercase transition-colors"
                  style={{ background: form.side === s ? (s === 'long' ? 'var(--green)' : 'var(--red)') : 'transparent', color: form.side === s ? '#000' : 'var(--text-muted)' }}>
                  {s}
                </button>
              ))}
            </div>
          </div>

          {/* Execution */}
          <div className="space-y-3" style={sectionStyle}>
            <p style={labelStyle}>Execution</p>
            <div>
              <label style={labelStyle}>Entry</label>
              <div className="grid grid-cols-2 gap-3 mt-1">
                <div className="space-y-1">
                  <label style={{ ...labelStyle, fontSize: 10 }}>QTY</label>
                  <input type="number" value={form.entry_qty} onChange={e => set('entry_qty', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
                <div className="space-y-1">
                  <label style={{ ...labelStyle, fontSize: 10 }}>Price</label>
                  <input type="number" step="0.01" value={form.entry_price} onChange={e => set('entry_price', e.target.value)} placeholder="0.00" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input type="checkbox" checked={positionOpen} onChange={e => setPositionOpen(e.target.checked)} />
              <span className="text-sm">Position still open</span>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>— journal it now, close it later by editing</span>
            </label>
            {!positionOpen && (
            <div>
              <label style={labelStyle}>Exit</label>
              <div className="grid grid-cols-2 gap-3 mt-1">
                <div className="space-y-1">
                  <label style={{ ...labelStyle, fontSize: 10 }}>QTY</label>
                  <input type="number" value={form.exit_qty} onChange={e => set('exit_qty', e.target.value)} className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
                <div className="space-y-1">
                  <label style={{ ...labelStyle, fontSize: 10 }}>Price</label>
                  <input type="number" step="0.01" value={form.exit_price} onChange={e => set('exit_price', e.target.value)} placeholder="0.00" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                </div>
              </div>
            </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label style={labelStyle}>Fees</label>
                <input type="number" step="0.01" min="0" value={form.fees} onChange={e => set('fees', e.target.value)} placeholder="0.00" className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
              {form.asset_type === 'futures' && (
                <div className="space-y-1">
                  <label style={labelStyle}>Point Value ($)</label>
                  <div className="flex gap-2">
                    <input type="number" step="0.01" value={form.point_value} onChange={e => set('point_value', e.target.value)} placeholder="5" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                    <span className="px-3 py-2 text-xs rounded-lg flex items-center" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      {FUTURES_PRESETS[form.symbol.toUpperCase()] ? 'auto' : 'manual'}
                    </span>
                  </div>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Auto-filled for common CME/CBOT symbols (MES, ES, MNQ, NQ, YM, RTY, CL, GC, ZN, 6E…)</p>
                </div>
              )}
              {form.asset_type === 'options' && (
                <div className="space-y-1">
                  <label style={labelStyle}>Contract Multiplier</label>
                  <input type="number" step="1" value={form.point_value} onChange={e => set('point_value', e.target.value)} placeholder="100" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>100 for standard equity options.</p>
                </div>
              )}
            </div>

            {/* Risk Management */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label style={labelStyle}>Stop Loss</label>
                <input type="number" step="0.01" value={form.stop_loss} onChange={e => set('stop_loss', e.target.value)} placeholder="0.00" className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
              <div className="space-y-1">
                <label style={labelStyle}>Take Profit</label>
                <input type="number" step="0.01" value={form.take_profit} onChange={e => set('take_profit', e.target.value)} placeholder="0.00" className="w-full px-3 py-2 text-sm" style={inputStyle} />
              </div>
            </div>

            {/* MAE / MFE — worst & best PRICE reached while open (not points/dollars),
                for exit-efficiency analytics. Live $ preview makes a points-typo obvious. */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label style={labelStyle}>Worst Price (MAE)</label>
                <input type="number" step="0.01" value={form.mae_price} onChange={e => set('mae_price', e.target.value)} placeholder="price reached against you" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                {(() => {
                  const mae = parseFloat(form.mae_price), entry = parseFloat(form.entry_price)
                  // Open positions hide the exit-qty input, so it's stuck at the
                  // default '1' — use entry_qty there instead, or the preview
                  // understates the dollar excursion by however many contracts.
                  const qty = parseFloat(positionOpen ? form.entry_qty : form.exit_qty) || 1
                  const pv = parseFloat(form.point_value) || 1
                  if (!Number.isFinite(mae) || !Number.isFinite(entry)) return null
                  const adverse = (form.side === 'long' ? entry - mae : mae - entry) * qty * pv
                  // A negative "adverse" means the price never actually went against
                  // you (that's an allowed MAE value — see the save-time comment) —
                  // say so instead of claiming a loss that didn't happen.
                  return adverse < 0
                    ? <p className="text-xs" style={{ color: 'var(--yellow)' }}>on the favorable side of entry — never went against you</p>
                    : <p className="text-xs" style={{ color: 'var(--text-muted)' }}>= ${adverse.toFixed(2)} against you</p>
                })()}
              </div>
              <div className="space-y-1">
                <label style={labelStyle}>Best Price (MFE)</label>
                <input type="number" step="0.01" value={form.mfe_price} onChange={e => set('mfe_price', e.target.value)} placeholder="price reached in your favor" className="w-full px-3 py-2 text-sm" style={inputStyle} />
                {(() => {
                  const mfe = parseFloat(form.mfe_price), entry = parseFloat(form.entry_price)
                  const qty = parseFloat(positionOpen ? form.entry_qty : form.exit_qty) || 1
                  const pv = parseFloat(form.point_value) || 1
                  if (!Number.isFinite(mfe) || !Number.isFinite(entry)) return null
                  const favorable = (form.side === 'long' ? mfe - entry : entry - mfe) * qty * pv
                  return favorable < 0
                    ? <p className="text-xs" style={{ color: 'var(--yellow)' }}>on the adverse side of entry — never ran in your favor</p>
                    : <p className="text-xs" style={{ color: 'var(--text-muted)' }}>= ${favorable.toFixed(2)} in your favor</p>
                })()}
              </div>
            </div>

            {/* Position sizing suggestion from the risk profile */}
            {posSize && (
              <div className="px-4 py-3 rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                <div className="flex items-center justify-between">
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Suggested size — up to {usd(posSize.riskDollars)} a trade, stop {posSize.stopPoints} pts
                  </span>
                  <span className="font-semibold" style={{ color: 'var(--text)' }}>
                    {posSize.contracts} {posSize.contracts === 1 ? 'contract' : 'contracts'}
                  </span>
                </div>
                {posSize.contracts > 0 && (
                  <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{usd(posSize.atRisk)} at risk before fees</p>
                )}
                {posSize.cappedByMax && (
                  <p className="text-xs mt-1" style={{ color: 'var(--yellow)' }}>Capped at your max of {account?.max_contracts} (risk allows {posSize.uncappedContracts}).</p>
                )}
                {posSize.contracts === 0 && !posSize.cappedByMax && (
                  <p className="text-xs mt-1" style={{ color: 'var(--yellow)' }}>
                    Stop is too wide: 1 contract would risk {usd(posSize.riskPerContract)}, over your {usd(posSize.riskDollars)} limit.
                  </p>
                )}
                {(() => {
                  // Flag a logged size larger than the plan — the suggestion is useless
                  // if nothing reacts when the trader types 5 where the plan says 2.
                  const qty = parseFloat(form.entry_qty)
                  if (!Number.isFinite(qty) || qty <= 0) return null
                  const maxC = account?.max_contracts && account.max_contracts > 0 ? account.max_contracts : null
                  if (maxC !== null && qty > maxC) {
                    return <p className="text-xs mt-1 font-semibold" style={{ color: 'var(--red)' }}>Logged {qty} contracts — over your hard max of {maxC}.</p>
                  }
                  if (posSize.contracts > 0 && qty > posSize.contracts) { // at 0 the line above says it
                    return <p className="text-xs mt-1" style={{ color: 'var(--yellow)' }}>Logged {qty}, which risks {usd(qty * posSize.riskPerContract)} — over your {usd(posSize.riskDollars)} limit.</p>
                  }
                  return null
                })()}
              </div>
            )}

            {riskDataFailed && (
              <p className="text-xs" style={{ color: 'var(--yellow)' }}>
                Risk data unavailable — position sizing and the daily loss-limit warning are disabled for this entry.
              </p>
            )}

            {/* P&L + R-Multiple Preview — only once both legs parse, so a half-filled
                form doesn't flash a fabricated -$250k loss */}
            {previewValid && (
              <div className="px-4 py-3 rounded-lg space-y-2" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                <div className="flex items-center justify-between">
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Net P&L</span>
                  <span className="font-semibold" style={{ color: preview.net >= 0 ? 'var(--green)' : 'var(--red)' }}>
                    {preview.net >= 0 ? '+' : ''}${preview.net.toFixed(2)}
                  </span>
                </div>
                {form.stop_loss && form.entry_price && (() => {
                  const entry = parseFloat(form.entry_price)
                  const sl = parseFloat(form.stop_loss)
                  const pv = parseFloat(form.point_value) || 1
                  const qty = parseFloat(form.exit_qty) || 1
                  const risk = Math.abs(entry - sl) * qty * pv
                  const rMultiple = risk > 0 ? preview.net / risk : 0
                  // Math.abs above hides a stop on the wrong side of entry — the R
                  // numbers look plausible while being computed off a nonsense stop.
                  // Non-blocking: a stop trailed past breakeven is a legitimate entry.
                  const wrongSide = form.side === 'long' ? sl >= entry : sl <= entry
                  return (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>R-Multiple (risk: ${risk.toFixed(2)})</span>
                        <span className="font-semibold" style={{ color: rMultiple >= 0 ? 'var(--green)' : 'var(--red)' }}>
                          {rMultiple >= 0 ? '+' : ''}{rMultiple.toFixed(2)}R
                        </span>
                      </div>
                      {wrongSide && (
                        <p className="text-xs" style={{ color: 'var(--yellow)' }}>
                          Stop is {form.side === 'long' ? 'above' : 'below'} entry for a {form.side} — if that&apos;s a trailed stop, fine; if it&apos;s your initial stop, the R-multiple is off.
                        </p>
                      )}
                    </>
                  )
                })()}
              </div>
            )}

            {/* Daily loss budget — always visible while a limit is configured, so the
                trader sees the remaining room BEFORE they're in breach territory. */}
            {dll !== null && isTodayTrade && !priorBreach && !wouldBreach && (() => {
              const left = Math.max(0, dll + todayPnlPrior)
              const usedPct = Math.max(0, -todayPnlPrior) / dll
              const color = usedPct >= 0.8 ? 'var(--red)' : usedPct >= 0.5 ? 'var(--yellow)' : 'var(--green)'
              return (
                <div className="px-4 py-2.5 rounded-lg text-xs" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--text-muted)' }}>
                      Today: <span style={{ color: todayPnlPrior >= 0 ? 'var(--green)' : 'var(--red)', fontWeight: 600 }}>{todayPnlPrior >= 0 ? '+' : '-'}${Math.abs(todayPnlPrior).toFixed(2)}</span> · ${dll.toFixed(0)} daily limit
                    </span>
                    <span style={{ color, fontWeight: 600 }}>${left.toFixed(2)} of room left</span>
                  </div>
                  {positionOpen && (
                    <p className="mt-1" style={{ color: 'var(--text-muted)' }}>
                      This trade is still open — its P&amp;L won&apos;t count toward today&apos;s total until it&apos;s closed.
                    </p>
                  )}
                </div>
              )
            })()}

            {/* Daily loss-limit circuit breaker */}
            {dll !== null && isTodayTrade && (priorBreach || wouldBreach) && (
              <div className="flex items-start gap-2 px-4 py-3 rounded-lg" style={{ background: 'color-mix(in srgb, var(--red) 12%, transparent)', border: '1px solid var(--red)' }}>
                <AlertTriangle size={16} style={{ color: 'var(--red)', marginTop: 1 }} />
                <div>
                  <p className="text-sm font-semibold" style={{ color: 'var(--red)' }}>
                    {priorBreach ? 'Daily loss limit already hit today' : 'This trade breaches your daily loss limit'}
                  </p>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Today would be {projectedToday >= 0 ? '+' : '-'}${Math.abs(projectedToday).toFixed(2)} against a ${dll.toFixed(2)} limit. Consider stopping for the day.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Reflect */}
          <div className="space-y-3" style={sectionStyle}>
            <p style={labelStyle}>Reflect</p>
            <div className="space-y-1">
              <label style={labelStyle}>Emotion</label>
              <div className="flex gap-2">
                {EMOTIONS.map(({ value, label }) => (
                  <button key={value} onClick={() => set('emotion', form.emotion === value ? '' : value)}
                    className="text-2xl p-1 rounded-lg transition-all"
                    style={{ opacity: form.emotion && form.emotion !== value ? 0.3 : 1, background: form.emotion === value ? 'var(--bg-hover)' : 'transparent' }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <label style={labelStyle}>Edge</label>
              <div className="flex flex-wrap gap-1.5">
                {EDGES.map(e => {
                  const on = form.edges.includes(e.key)
                  return (
                    <button key={e.key} type="button"
                      onClick={() => setForm(f => ({ ...f, edges: on ? f.edges.filter(k => k !== e.key) : [...f.edges, e.key] }))}
                      className="px-2.5 py-1 rounded-full text-xs transition-colors"
                      style={{ background: on ? 'var(--accent)' : 'var(--bg)', color: on ? '#000' : 'var(--text-muted)', border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}` }}>
                      {e.label}
                    </button>
                  )
                })}
              </div>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Which edge(s) was this trade based on? Leave blank if none — the Edges page compares each edge against your no-edge trades.</p>
            </div>
            <div className="space-y-1">
              <label style={labelStyle}>Setup Tags</label>
              <input type="text" value={form.setup_tags} onChange={e => set('setup_tags', e.target.value)} placeholder="e.g. vwap-reclaim, with-trend, A+" className="w-full px-3 py-2 text-sm" style={inputStyle} />
              {/* Vocabulary chips — anything used on a past trade is one click away, so
                  spellings stay canonical and analytics don't fragment on typos. */}
              {(() => {
                const parts = form.setup_tags.split(',')
                const fragment = (parts[parts.length - 1] ?? '').trim().toLowerCase()
                const done = parts.slice(0, -1).map(s => s.trim().toLowerCase()).filter(Boolean)
                const suggestions = knownTags.filter(t => {
                  const k = t.toLowerCase()
                  if (done.includes(k) || k === fragment) return false
                  return fragment ? k.includes(fragment) : true
                }).slice(0, 8)
                if (suggestions.length === 0) return null
                const addTag = (tag: string) => {
                  // If the last comma-segment is ALREADY a complete known tag (e.g.
                  // editing a saved trade with no trailing comma), it's a finished tag,
                  // not a fragment being typed — append instead of replacing it. Only
                  // an in-progress partial (e.g. "with-tr") should be dropped in favor
                  // of the clicked suggestion.
                  const fragmentIsComplete = fragment !== '' && knownTags.some(t => t.toLowerCase() === fragment)
                  const base = (fragmentIsComplete ? parts : parts.slice(0, -1)).map(s => s.trim()).filter(Boolean)
                  set('setup_tags', [...base, tag].join(', ') + ', ')
                }
                return (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {suggestions.map(tag => (
                      <button key={tag} onClick={() => addTag(tag)}
                        className="px-2 py-0.5 rounded-full text-xs transition-colors hover:opacity-80"
                        style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                        + {tag}
                      </button>
                    ))}
                  </div>
                )
              })()}
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Comma-separated — past tags appear as you type</p>
            </div>
            <div className="space-y-1">
              <label style={labelStyle}>Strategy</label>
              <input type="text" list="strategy-options" value={form.strategy} onChange={e => set('strategy', e.target.value)} placeholder="e.g. ORB, VWAP reclaim" className="w-full px-3 py-2 text-sm" style={inputStyle} />
              <datalist id="strategy-options">
                {knownStrategies.map(s => <option key={s} value={s} />)}
              </datalist>
            </div>
            <div className="space-y-1">
              <label style={labelStyle}>Exit Reason</label>
              <input type="text" value={form.exit_reason} onChange={e => set('exit_reason', e.target.value)} placeholder="e.g. Target hit" className="w-full px-3 py-2 text-sm" style={inputStyle} />
            </div>
            <div className="space-y-1">
              <label style={labelStyle}>Notes</label>
              <NotesField value={form.notes} onChange={v => set('notes', v)} rows={3} placeholder="What happened?" className="w-full px-3 py-2 text-sm resize-none" style={inputStyle} />
            </div>

            {/* Screenshots — attached to THIS trade, not the day's general gallery */}
            <div className="space-y-1">
              <label style={labelStyle}>Screenshots</label>
              <div
                className="flex items-center gap-2 flex-wrap p-2 rounded-lg"
                style={{ background: 'var(--bg)', border: '1px dashed var(--border)' }}
                onDragOver={e => e.preventDefault()}
                onDrop={e => { e.preventDefault(); handleShotFiles(e.dataTransfer.files) }}
              >
                {shots.map(s => <TradeShotThumb key={s.id} shot={s} onDelete={() => deleteShot(s)} />)}
                {pendingShots.map((f, i) => (
                  <PendingShotThumb key={`${f.name}-${i}`} file={f} onRemove={() => setPendingShots(prev => prev.filter((_, j) => j !== i))} />
                ))}
                <button onClick={() => shotInputRef.current?.click()} disabled={uploadingShot}
                  className="h-16 w-24 rounded flex flex-col items-center justify-center gap-1 shrink-0 disabled:opacity-50"
                  style={{ border: '1px dashed var(--border)', color: 'var(--text-muted)' }}>
                  <Upload size={14} />
                  <span style={{ fontSize: 10 }}>{uploadingShot ? 'Uploading…' : 'Add'}</span>
                </button>
                <input ref={shotInputRef} type="file" accept="image/*" multiple className="hidden"
                  onChange={e => { if (e.target.files) handleShotFiles(e.target.files); e.target.value = '' }} />
              </div>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Chart at entry, exit, setup — tied to this trade{!isEditing && pendingShots.length > 0 ? ` (uploads when you save)` : ''}.
              </p>
              {shotError && <p className="text-xs" style={{ color: 'var(--red)' }}>{shotError}</p>}
            </div>
          </div>

          {/* Review — added AFTER every existing field, so the form's existing fields,
              labels and order are unchanged (automation drives this form). */}
          <div className="space-y-3" style={sectionStyle}>
            <p style={labelStyle}>Review</p>
            <div className="space-y-1">
              <span id={`${titleId}-plan`} style={labelStyle}>Followed your plan?</span>
              <div className="flex gap-1.5" role="group" aria-labelledby={`${titleId}-plan`}>
                {([['yes', 'Yes'], ['no', 'No']] as const).map(([value, label]) => {
                  const on = form.followed_plan === value
                  const color = value === 'yes' ? 'var(--green)' : 'var(--red)'
                  return (
                    <button key={value} type="button" aria-pressed={on}
                      onClick={() => setForm(f => ({ ...f, followed_plan: f.followed_plan === value ? '' : value }))}
                      className="px-4 py-1 rounded-full text-xs transition-colors"
                      style={{ background: on ? color : 'var(--bg)', color: on ? '#000' : 'var(--text-muted)', border: `1px solid ${on ? color : 'var(--border)'}` }}>
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="space-y-1">
              <span id={`${titleId}-mistakes`} style={labelStyle}>Mistakes</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={`${titleId}-mistakes`}>
                {MISTAKES.map(m => {
                  const on = form.mistakes.includes(m.key)
                  return (
                    <button key={m.key} type="button" aria-pressed={on}
                      onClick={() => setForm(f => ({ ...f, mistakes: on ? f.mistakes.filter(k => k !== m.key) : [...f.mistakes, m.key] }))}
                      className="px-2.5 py-1 rounded-full text-xs transition-colors"
                      style={{ background: on ? 'var(--red-bg)' : 'var(--bg)', color: on ? 'var(--red)' : 'var(--text-muted)', border: `1px solid ${on ? 'var(--red)' : 'var(--border)'}` }}>
                      {m.label}
                    </button>
                  )
                })}
              </div>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Tag what went wrong. Analytics adds up what each mistake costs you.</p>
              {(() => {
                const extra = (suggestedMistakes ?? []).filter(k => !form.mistakes.includes(k))
                if (extra.length === 0) return null
                return (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Suggested from your trade order:</span>
                    {extra.map(k => (
                      <button key={k} type="button" title={SUGGESTION_REASON[k]}
                        onClick={() => setForm(f => (f.mistakes.includes(k) ? f : { ...f, mistakes: [...f.mistakes, k] }))}
                        className="px-2.5 py-1 rounded-full text-xs"
                        style={{ background: 'var(--bg)', color: 'var(--text)', border: '1px dashed var(--red)' }}>
                        + {mistakeLabel(k)}
                      </button>
                    ))}
                  </div>
                )
              })()}
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
              <input type="checkbox" checked={form.reviewed} onChange={e => { const v = e.target.checked; setForm(f => ({ ...f, reviewed: v })) }} />
              Reviewed
            </label>
            <div className="space-y-1">
              <span id={`${titleId}-rating`} style={labelStyle}>Execution rating</span>
              <div className="flex flex-wrap items-center gap-1" role="group" aria-labelledby={`${titleId}-rating`}>
                {[1, 2, 3, 4, 5].map(n => {
                  const on = form.rating != null && n <= form.rating
                  return (
                    <button key={n} type="button" aria-pressed={form.rating === n} aria-label={`${n} star${n === 1 ? '' : 's'}: ${RATING_HINTS[n]}`}
                      title={RATING_HINTS[n]}
                      onClick={() => setForm(f => ({ ...f, rating: f.rating === n ? null : n }))}
                      className="w-8 h-8 rounded-lg text-lg leading-none"
                      style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: on ? 'var(--yellow)' : 'var(--text-muted)' }}>
                      {on ? '★' : '☆'}
                    </button>
                  )
                })}
                <span className="text-xs ml-1" style={{ color: 'var(--text-muted)' }}>
                  {form.rating != null ? RATING_HINTS[form.rating] : 'How well you executed — not the result'}
                </span>
              </div>
            </div>
          </div>

          {error && <p className="text-sm" style={{ color: 'var(--red)' }}>{error}</p>}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 shrink-0" style={{ borderTop: '1px solid var(--border)' }}>
          <div>
            {isEditing && !confirmDelete && (
              <button onClick={() => setConfirmDelete(true)} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm transition-opacity hover:opacity-70" style={{ color: 'var(--red)', border: '1px solid var(--red)' }}>
                <Trash2 size={14} /> Delete
              </button>
            )}
            {isEditing && confirmDelete && (
              <div className="flex items-center gap-2">
                <span className="text-sm" style={{ color: 'var(--text-muted)' }}>Sure?</span>
                <button onClick={handleDelete} disabled={deleting || saving} className="px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--red)', color: '#fff' }}>
                  {deleting ? 'Deleting...' : 'Yes, delete'}
                </button>
                <button onClick={() => setConfirmDelete(false)} className="px-4 py-2 rounded-lg text-sm" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                  Cancel
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-3">
            <button onClick={safeClose} className="px-5 py-2 rounded-lg text-sm transition-opacity hover:opacity-70" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
              Cancel
            </button>
            <button onClick={handleSave} disabled={saving || deleting} className="px-5 py-2 rounded-lg text-sm font-semibold transition-opacity disabled:opacity-50" style={{ background: 'var(--accent)', color: '#000' }}>
              {saving ? 'Saving...' : isEditing ? 'Update Trade' : 'Save Trade'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
