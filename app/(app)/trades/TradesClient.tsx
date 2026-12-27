'use client'

import { negUsd, price, signedUsd, tradeTimes } from '@/lib/format'
import Link from 'next/link'
import { tradingDate } from '@/lib/risk'
import { PERIODS, filterByPeriod, filterByDateRange, type Period } from '@/lib/periods'
import { useState, useMemo, useRef, useEffect } from 'react'
import { Share2, Plus, PlayCircle, ShieldAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { isOpenTrade, type Trade, type AssetType, type Side } from '@/lib/types'
import TradeModal from '@/components/TradeModal'
import { SESSIONS, sessionLabel } from '@/lib/sessions'
import { distinctValues, splitTags, matchesExtraFilters, sortRows, ANY_MISTAKE, NO_MISTAKE, NO_RATING, type SortDir, type SortValue } from '@/lib/tradeFilters'
import { RATING_HINTS, stars } from '@/lib/rating'
import { MISTAKES, mistakeLabel, isReviewed, REVIEW_MIGRATION, SUGGESTION_REASON } from '@/lib/mistakes'
import { suggestMistakes } from '@/lib/behavior'
import { createClient } from '@/lib/supabase/client'
import RuleBreaksCard from '@/components/RuleBreaksCard'
import { RULE_KEYS, RULE_LABEL, checkRules, summarizeBreaks, describeRules, matchesRuleFilter, parseRuleFilter, type RuleBreak, type RuleCheck, type RuleFilter } from '@/lib/planRules'
import { countTrades, indexSplitFills, spreadToFills } from '@/lib/splitFills'

export default function TradesClient({ trades, initialFrom = '', initialTo = '', accountNames, ruleCheck, initialRule = '', canReplay }: {
  trades: Trade[], initialFrom?: string, initialTo?: string, accountNames?: Record<string, string>
  ruleCheck?: RuleCheck   // plan rules + account limits every trade is checked against
  initialRule?: RuleFilter // ?rule= (Dashboard / Weekly Review "See these trades")
  canReplay: boolean // the Replay page is only the owner's (lib/owner)
}) {
  const router = useRouter()
  const [showModal, setShowModal] = useState(false)
  const [editTrade, setEditTrade] = useState<Trade | null>(null)
  const [period, setPeriod] = useState<Period | null>(null)
  const [symbol, setSymbol] = useState('')
  const [assetType, setAssetType] = useState<AssetType | 'All'>('All')
  const [side, setSide] = useState<Side | 'All'>('All')
  const [fromDate, setFromDate] = useState(initialFrom)
  const [toDate, setToDate] = useState(initialTo)
  // Extra filters (added after the original controls; AND-ed with them).
  const [strategy, setStrategy] = useState('')
  const [tag, setTag] = useState('')
  const [session, setSession] = useState('')
  const [search, setSearch] = useState('')
  const [mistake, setMistake] = useState('')
  const [review, setReview] = useState<'' | 'reviewed' | 'unreviewed'>('')
  const [rating, setRating] = useState('')
  const [rule, setRule] = useState<RuleFilter>(initialRule)
  // Column sort; null = the server's default order (newest first), unchanged.
  const [sort, setSort] = useState<{ key: string; dir: SortDir } | null>(null)
  // Auto-tag: mistake tags suggested by trade order, applied only after confirming.
  const [autoTagOpen, setAutoTagOpen] = useState(false)
  const [autoTagging, setAutoTagging] = useState(false)
  const [autoTagMsg, setAutoTagMsg] = useState<{ ok: boolean; text: string } | null>(null)

  // Dropdown options come from the loaded trades (case-insensitive de-dupe).
  const strategyOptions = useMemo(() => distinctValues(trades.map(t => t.strategy)), [trades])
  const tagOptions = useMemo(() => distinctValues(trades.flatMap(t => splitTags(t.setup_tags))), [trades])

  function clearFilters() {
    setPeriod(null); setSymbol(''); setAssetType('All'); setSide('All'); setFromDate(''); setToDate('')
    setStrategy(''); setTag(''); setSession(''); setSearch(''); setMistake(''); setReview(''); setRating(''); setRule('')
  }
  const anyFilter = period !== null || symbol !== '' || assetType !== 'All' || side !== 'All' || fromDate !== '' || toDate !== ''
    || strategy !== '' || tag !== '' || session !== '' || search !== '' || mistake !== '' || review !== '' || rating !== '' || rule !== ''

  // Split fills (lib/splitFills): the list shows every saved row, but rule checks and
  // suggestions count a position saved as several rows once, then show the result on
  // each of its rows.
  const { positions, positionOf } = useMemo(() => indexSplitFills(trades), [trades])
  // Rule checks run on EVERY loaded trade (a day's count, loss streak and running
  // P&L don't depend on filters); the card and the Rules filter read the result.
  const positionBreaks = useMemo(() => checkRules(positions, ruleCheck?.rules ?? null, ruleCheck?.limits ?? {}), [positions, ruleCheck])
  const breaks = useMemo(() => {
    const byRow = new Map<Trade, RuleBreak[]>()
    for (const t of trades) {
      const found = positionBreaks.get(positionOf.get(t)!)
      if (found) byRow.set(t, found)
    }
    return byRow
  }, [trades, positionOf, positionBreaks])
  const rulesText = useMemo(() => (ruleCheck ? describeRules(ruleCheck.rules, ruleCheck.limits) : []), [ruleCheck])

  // Every filter but Rules — the rule-breaks card summarizes this, so it stays put
  // while you click through its rules.
  const unruled = useMemo(() => {
    let t = [...trades]
    // Period buttons bucket by TRADING day (lib/periods, same as Dashboard/Analytics);
    // the From/To inputs use the same trading-day basis (so Calendar/Review day links match).
    if (period) t = filterByPeriod(t, period)
    if (symbol.trim()) t = t.filter(x => x.symbol.toLowerCase().includes(symbol.toLowerCase()))
    if (assetType !== 'All') t = t.filter(x => x.asset_type === assetType)
    if (side !== 'All') t = t.filter(x => x.side === side)
    t = filterByDateRange(t, fromDate, toDate)
    if (strategy || tag || session || search.trim() || mistake || review || rating) {
      const f = { strategy, tag, session, search, mistake, review, rating }
      t = t.filter(x => matchesExtraFilters(x, f))
    }
    return t
  }, [trades, period, symbol, assetType, side, fromDate, toDate, strategy, tag, session, search, mistake, review, rating])
  const filtered = useMemo(
    () => (rule ? unruled.filter(t => matchesRuleFilter(breaks.get(t), t.net_pnl != null, rule)) : unruled),
    [unruled, rule, breaks],
  )
  // Counted per position, like the rule checks: a split fill's rows are one trade.
  const ruleSummary = useMemo(
    () => summarizeBreaks([...new Set(unruled.map(t => positionOf.get(t)!))], positionBreaks),
    [unruled, positionOf, positionBreaks],
  )

  // Suggestions use EVERY loaded trade (a day's sequence doesn't depend on filters);
  // the bulk action only touches the trades shown that haven't been reviewed yet.
  const suggestions = useMemo(() => spreadToFills(suggestMistakes(positions), positions), [positions])
  // The review columns come from a migration; select('*') rows lack them until it runs.
  const reviewColumns = trades.length === 0 || 'mistakes' in trades[0]
  const autoTagTargets = useMemo(
    () => filtered.filter(t => suggestions.has(t.id) && !isReviewed(t)),
    [filtered, suggestions],
  )
  const autoTagCounts = useMemo(() => {
    const c = new Map<string, number>()
    for (const t of autoTagTargets) for (const k of suggestions.get(t.id)!) c.set(k, (c.get(k) ?? 0) + 1)
    return [...c.entries()]
  }, [autoTagTargets, suggestions])

  async function applyAutoTags() {
    setAutoTagging(true)
    setAutoTagMsg(null)
    const supabase = createClient()
    // Copies-once view: each row stands for every account's copy of the trade
    // (lib/copies copy_ids). Those copies aren't on the page, so load their own review
    // fields first: a copy keeps its own tags (the suggestion is added to them), and a
    // copy you already reviewed is left alone.
    const copyIds = [...new Set(autoTagTargets.flatMap(t => (t as { copy_ids?: string[] }).copy_ids ?? []))]
    const copyRows = new Map<string, { mistakes: string[] | null; followed_plan: boolean | null; reviewed: boolean | null }>()
    for (let i = 0; i < copyIds.length; i += 200) {
      const { data, error } = await supabase.from('trades').select('id, mistakes, followed_plan, reviewed').in('id', copyIds.slice(i, i + 200))
      if (error) {
        setAutoTagMsg({ ok: false, text: `Could not load the copied fills on your other accounts: ${error.message}. Nothing was tagged.` })
        setAutoTagging(false)
        return
      }
      for (const r of data ?? []) copyRows.set(r.id, r)
    }
    // One update per distinct tag set (at most a handful), ids chunked to keep URLs short.
    const groups = new Map<string, string[]>()
    const add = (ids: string[], tags: string[]) => {
      const k = [...new Set(tags)].join(',')
      groups.set(k, [...(groups.get(k) ?? []), ...ids])
    }
    // The rows of one split position list the same copies, so each copy is done once.
    const copiesDone = new Set<string>()
    let copiesTagged = 0
    for (const t of autoTagTargets) {
      const suggested = suggestions.get(t.id)!
      add([t.id], [...(t.mistakes ?? []), ...suggested])
      for (const id of (t as { copy_ids?: string[] }).copy_ids ?? []) {
        if (copiesDone.has(id)) continue
        copiesDone.add(id)
        const c = copyRows.get(id)
        if (!c || isReviewed({ mistakes: c.mistakes, followed_plan: c.followed_plan, reviewed: c.reviewed ?? false })) continue
        add([id], [...(c.mistakes ?? []), ...suggested])
        copiesTagged++
      }
    }
    let done = 0
    for (const [k, ids] of groups) {
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200)
        const { error } = await supabase.from('trades').update({ mistakes: k.split(',') }).in('id', chunk)
        if (error) {
          const missing = /mistakes/.test(error.message) && /column|schema cache/i.test(error.message)
          setAutoTagMsg({ ok: false, text: missing
            ? `The Review columns don't exist yet. Run ${REVIEW_MIGRATION} in the Supabase SQL Editor, then try again.`
            : `Could not tag trades: ${error.message}${done ? ` (${done} were tagged before the error)` : ''}` })
          setAutoTagging(false)
          if (done) router.refresh()
          return
        }
        done += chunk.length
      }
    }
    setAutoTagging(false)
    setAutoTagOpen(false)
    const shown = autoTagTargets.length
    const copies = copiesTagged
    setAutoTagMsg({ ok: true, text: `Tagged ${shown} trade${shown === 1 ? '' : 's'}${copies > 0 ? ` (and ${copies} copied fill${copies === 1 ? '' : 's'} on your other accounts)` : ''}. Open any of them to change its tags.` })
    router.refresh()
  }

  // Sortable columns: header label -> value to sort by. Nulls always sort last
  // (lib/tradeFilters.sortRows). The replay column ('') isn't sortable.
  const sortGetters: Record<string, (t: Trade) => SortValue> = {
    Date: t => `${t.date} ${t.time ?? ''} ${t.created_at ?? ''}`,
    Account: t => (t.account_id ? accountNames?.[t.account_id] : null),
    Time: t => t.time,
    Symbol: t => t.symbol,
    Type: t => t.asset_type,
    Side: t => t.side,
    Entry: t => t.entry_price,
    Exit: t => t.exit_price,
    Qty: t => t.entry_qty,
    Fees: t => t.fees,
    'Gross P&L': t => t.gross_pnl,
    'Net P&L': t => t.net_pnl,
    // LOSS < BE < WIN; open trades have no result yet, so they go last.
    Result: t => (isOpenTrade(t) ? null : Math.sign(t.net_pnl ?? 0)),
  }
  const rows = sort && sortGetters[sort.key] ? sortRows(filtered, sortGetters[sort.key], sort.dir) : filtered
  function toggleSort(key: string) {
    setSort(s => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))
  }

  // Stats count CLOSED trades only — an open position has no realized P&L and would
  // dilute the win rate as a phantom breakeven. A split fill's rows count as one trade,
  // as on every other page.
  const closed = filtered.filter(t => !isOpenTrade(t))
  const { trades: closedCount, wins } = countTrades(closed, positionOf)
  const openCount = countTrades(filtered.filter(isOpenTrade), positionOf).trades
  const netPnl = closed.reduce((s, t) => s + (t.net_pnl ?? 0), 0)
  const grossPnl = closed.reduce((s, t) => s + (t.gross_pnl ?? 0), 0)
  const fees = closed.reduce((s, t) => s + (t.fees ?? 0), 0)
  const winRate = closedCount ? ((wins / closedCount) * 100).toFixed(1) : '0.0'

  const fmt = signedUsd

  // Share = copy a plain-text summary of exactly what's on screen (the filtered view)
  // to the clipboard. Nothing leaves the browser; no account names.
  const [shareState, setShareState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const shareTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (shareTimer.current) clearTimeout(shareTimer.current) }, [])

  async function shareSummary() {
    const range = [
      period ? (period === 'Today' || period === 'YTD' ? period : `This ${period.toLowerCase()}`) : '',
      fromDate || toDate ? `${fromDate || '…'} – ${toDate || '…'}` : '',
    ].filter(Boolean).join(', ') || 'All time'
    const extra = [
      symbol.trim(), assetType !== 'All' ? assetType : '', side !== 'All' ? side : '',
      strategy ? `strategy ${strategy}` : '', tag ? `tag ${tag}` : '', session ? sessionLabel(session) : '',
      search.trim() ? `"${search.trim()}"` : '',
      mistake === ANY_MISTAKE ? 'any mistake' : mistake === NO_MISTAKE ? 'no mistakes' : mistake ? mistakeLabel(mistake) : '',
      review,
      rating === NO_RATING ? 'unrated' : rating ? `${rating}★` : '',
      rule === 'any' ? 'broke a rule' : rule === 'none' ? 'no rule broken' : rule ? RULE_LABEL[rule].toLowerCase() : '',
    ].filter(Boolean).join(', ')
    const text = [
      `Trades — ${range}${extra ? ` (${extra})` : ''}`,
      `Trades: ${closedCount} closed${openCount > 0 ? `, ${openCount} open` : ''}`,
      `Net P&L: ${fmt(netPnl)}`,
      `Gross P&L: ${fmt(grossPnl)}`,
      `Fees: ${negUsd(fees)}`,
      `Win rate: ${winRate}% (${wins}/${closedCount})`,
    ].join('\n')
    let ok = true
    try { await navigator.clipboard.writeText(text) } catch { ok = false }
    setShareState(ok ? 'copied' : 'failed')
    if (shareTimer.current) clearTimeout(shareTimer.current)
    shareTimer.current = setTimeout(() => setShareState('idle'), 2000)
  }

  const inputStyle = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 8 }
  const selectStyle = { ...inputStyle, appearance: 'none' as const }

  return (
    <div className="space-y-4">
      {/* Title row */}
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <h2 className="text-xl font-semibold">Trade Log</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={shareSummary} disabled={filtered.length === 0} title="Copy a summary of this view"
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm disabled:opacity-50" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: shareState === 'failed' ? 'var(--red)' : 'var(--text-muted)' }}>
            <Share2 size={14} /> {shareState === 'copied' ? 'Copied' : shareState === 'failed' ? "Couldn't copy" : 'Share'}
          </button>
          <button onClick={() => setShowModal(true)} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold" style={{ background: 'var(--accent)', color: '#000' }}>
            <Plus size={14} /> Add Trade
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl p-5 space-y-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <div className="flex flex-wrap gap-4 items-end">
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Period</label>
            <div className="flex gap-1">
              {PERIODS.map(p => (
                <button key={p} onClick={() => setPeriod(period === p ? null : p)}
                  className="px-3 py-1.5 rounded-lg text-sm transition-colors"
                  style={{ background: period === p ? 'var(--accent)' : 'var(--bg)', color: period === p ? '#000' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Symbol</label>
            <input value={symbol} onChange={e => setSymbol(e.target.value)} placeholder="e.g. /ES" className="px-3 py-1.5 text-sm w-32" style={inputStyle} />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Asset Type</label>
            <select value={assetType} onChange={e => setAssetType(e.target.value as AssetType | 'All')} className="px-3 py-1.5 text-sm pr-8" style={selectStyle}>
              <option>All</option>
              {(['options','futures','stocks','crypto','bets'] as AssetType[]).map(t => <option key={t} value={t} className="capitalize">{t}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Side</label>
            <select value={side} onChange={e => setSide(e.target.value as Side | 'All')} className="px-3 py-1.5 text-sm pr-8" style={selectStyle}>
              <option>All</option>
              <option value="long">Long</option>
              <option value="short">Short</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>From</label>
            <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="px-3 py-1.5 text-sm" style={inputStyle} />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>To</label>
            <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="px-3 py-1.5 text-sm" style={inputStyle} />
          </div>
          {/* Added filters — after the original controls, which keep their order. */}
          <div className="space-y-1.5">
            <label htmlFor="trades-filter-strategy" className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Strategy</label>
            <select id="trades-filter-strategy" value={strategy} onChange={e => setStrategy(e.target.value)} className="px-3 py-1.5 text-sm pr-8 max-w-48" style={selectStyle}>
              <option value="">All</option>
              {strategyOptions.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="trades-filter-tag" className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Setup Tag</label>
            <select id="trades-filter-tag" value={tag} onChange={e => setTag(e.target.value)} className="px-3 py-1.5 text-sm pr-8 max-w-48" style={selectStyle}>
              <option value="">All</option>
              {tagOptions.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="trades-filter-session" className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Session</label>
            <select id="trades-filter-session" value={session} onChange={e => setSession(e.target.value)} className="px-3 py-1.5 text-sm pr-8" style={selectStyle}>
              <option value="">All</option>
              {SESSIONS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="trades-filter-search" className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Search</label>
            <input id="trades-filter-search" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Notes, symbol, strategy, tags" className="px-3 py-1.5 text-sm w-56 max-w-full" style={inputStyle} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="trades-filter-mistake" className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Mistake</label>
            <select id="trades-filter-mistake" value={mistake} onChange={e => setMistake(e.target.value)} className="px-3 py-1.5 text-sm pr-8 max-w-48" style={selectStyle}>
              <option value="">All</option>
              <option value={ANY_MISTAKE}>Any mistake</option>
              <option value={NO_MISTAKE}>No mistakes</option>
              {MISTAKES.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="trades-filter-review" className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Reviewed</label>
            <select id="trades-filter-review" value={review} onChange={e => setReview(e.target.value as '' | 'reviewed' | 'unreviewed')} className="px-3 py-1.5 text-sm pr-8" style={selectStyle}>
              <option value="">All</option>
              <option value="reviewed">Reviewed</option>
              <option value="unreviewed">Not reviewed</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="trades-filter-rating" className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Rating</label>
            <select id="trades-filter-rating" value={rating} onChange={e => setRating(e.target.value)} className="px-3 py-1.5 text-sm pr-8" style={selectStyle}>
              <option value="">All</option>
              {[5, 4, 3, 2, 1].map(n => <option key={n} value={String(n)}>{stars(n)} {RATING_HINTS[n]}</option>)}
              <option value={NO_RATING}>Unrated</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="trades-filter-rules" className="block text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Rules</label>
            <select id="trades-filter-rules" value={rule} onChange={e => setRule(parseRuleFilter(e.target.value))} className="px-3 py-1.5 text-sm pr-8 max-w-56" style={selectStyle}>
              <option value="">All</option>
              <option value="any">Broke a rule</option>
              <option value="none">No rule broken</option>
              {RULE_KEYS.map(k => <option key={k} value={k}>{RULE_LABEL[k]}</option>)}
            </select>
          </div>
          {/* "Clear all filters", not "Clear filters": that exact text already belongs to
              the empty-state button, and automation that clicks by text must not see two. */}
          {anyFilter && (
            <button onClick={clearFilters} className="px-3 py-1.5 rounded-lg text-sm" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
              Clear all filters
            </button>
          )}
        </div>
      </div>

      {/* Auto-tag mistakes suggested by trade order (after the filters, before stats). */}
      {(autoTagTargets.length > 0 || autoTagMsg) && (
        <div className="rounded-xl px-4 py-3 text-sm space-y-2" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          {autoTagTargets.length > 0 && !autoTagOpen && (
            <div className="flex flex-wrap items-center gap-3">
              <span style={{ color: 'var(--text-muted)' }}>
                {autoTagTargets.length} unreviewed trade{autoTagTargets.length === 1 ? '' : 's'} shown look{autoTagTargets.length === 1 ? 's' : ''} like
                {' '}{autoTagCounts.map(([k]) => mistakeLabel(k).toLowerCase()).join(', ')} from the order you took them.
              </span>
              <button type="button" onClick={() => { setAutoTagOpen(true); setAutoTagMsg(null) }}
                className="px-3 py-1.5 rounded-lg text-sm" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                Auto-tag mistakes
              </button>
            </div>
          )}
          {autoTagOpen && (
            <div className="space-y-2">
              <ul className="space-y-0.5">
                {autoTagCounts.map(([k, n]) => (
                  <li key={k}><span className="font-semibold">{mistakeLabel(k)}</span> on {n} trade{n === 1 ? '' : 's'} <span style={{ color: 'var(--text-muted)' }}>— {SUGGESTION_REASON[k]}</span></li>
                ))}
              </ul>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Adds these tags to the {autoTagTargets.length} unreviewed trade{autoTagTargets.length === 1 ? '' : 's'} shown (existing tags are kept).
                Tagged trades count as reviewed in Analytics.
                {!reviewColumns && <> The Review columns don&apos;t exist yet: run <code>{REVIEW_MIGRATION}</code> in the Supabase SQL Editor first.</>}
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={applyAutoTags} disabled={autoTagging || !reviewColumns}
                  className="px-3 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--accent)', color: '#000' }}>
                  {autoTagging ? 'Tagging…' : `Tag ${autoTagTargets.length} trade${autoTagTargets.length === 1 ? '' : 's'}`}
                </button>
                <button type="button" onClick={() => setAutoTagOpen(false)} disabled={autoTagging}
                  className="px-3 py-1.5 rounded-lg text-sm" style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                  Not now
                </button>
              </div>
            </div>
          )}
          {autoTagMsg && <p className="text-sm" style={{ color: autoTagMsg.ok ? 'var(--green)' : 'var(--red)' }}>{autoTagMsg.text}</p>}
        </div>
      )}

      {/* Trades that broke a rule the journal checks (Trading Plan + account limits). */}
      {rulesText.length > 0 && (
        <RuleBreaksCard summary={ruleSummary} rulesText={rulesText} scope={anyFilter && unruled.length !== trades.length ? 'matching your filters' : ''}
          onPick={k => setRule(k)} active={rule} />
      )}

      {/* Stats row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px rounded-xl overflow-hidden" style={{ border: '1px solid var(--border)' }}>
        {[
          { label: 'Trades', value: openCount > 0 ? `${closedCount} +${openCount} open` : String(closedCount), color: 'var(--text)' },
          { label: 'Net P&L', value: fmt(netPnl), color: netPnl >= 0 ? 'var(--green)' : 'var(--red)' },
          { label: 'Gross P&L', value: fmt(grossPnl), color: grossPnl >= 0 ? 'var(--green)' : 'var(--red)' },
          { label: 'Fees', value: negUsd(fees), color: 'var(--red)' },
          { label: 'Win Rate', value: `${winRate}%`, color: parseFloat(winRate) >= 50 ? 'var(--green)' : 'var(--red)' },
          { label: 'Wins', value: String(wins), color: 'var(--green)' },
        ].map(s => (
          <div key={s.label} className="px-5 py-4 text-center" style={{ background: 'var(--bg-card)' }}>
            <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>{s.label}</p>
            <p className="font-semibold" style={{ color: s.color }}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="rounded-xl overflow-x-auto" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            {trades.length > 0 ? (
              <>
                <p className="font-semibold mb-1">No trades match these filters</p>
                <button
                  onClick={clearFilters}
                  className="text-sm underline" style={{ color: 'var(--text-muted)' }}>
                  Clear filters
                </button>
              </>
            ) : (
              <>
                <p className="font-semibold mb-1">No trades yet</p>
                <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Add your first trade to get started</p>
              </>
            )}
          </div>
        ) : (
          <table className="w-full text-sm min-w-[720px]">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                {['Date', ...(accountNames ? ['Account'] : []), 'Time', 'Symbol', 'Type', 'Side', 'Entry', 'Exit', 'Qty', 'Fees', 'Gross P&L', 'Net P&L', 'Result', ''].map(h => {
                  const active = sort?.key === h
                  return (
                    <th key={h} className="px-4 py-3 text-left text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}
                      aria-sort={sortGetters[h] ? (active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}>
                      {sortGetters[h] ? (
                        // Same header text; a button so it's keyboard-reachable. Click
                        // sorts ascending, click again reverses.
                        <button type="button" onClick={() => toggleSort(h)} title={`Sort by ${h}`}
                          className="inline-flex items-center gap-1 uppercase tracking-wider hover:opacity-80" style={{ color: active ? 'var(--text)' : 'inherit' }}>
                          {h}
                          {active && <span aria-hidden="true">{sort!.dir === 'asc' ? '▲' : '▼'}</span>}
                        </button>
                      ) : h}
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map(t => {
                const isOpen = isOpenTrade(t)
                const pnl = t.net_pnl ?? 0
                const win = pnl > 0
                const be = pnl === 0
                const broke = breaks.get(t)
                const pieces = (positionOf.get(t)?.fill_ids.length ?? 0) + 1
                return (
                  <tr key={t.id} style={{ borderBottom: '1px solid var(--border)', cursor: 'pointer' }} className="hover:opacity-80" onClick={() => setEditTrade(t)}>
                    <td className="px-4 py-3 text-xs" style={{ color: 'var(--text-muted)' }}>{t.date}</td>
                    {accountNames && <td className="px-4 py-3 text-xs whitespace-nowrap" style={{ color: t.account_id ? 'var(--text-muted)' : 'var(--yellow)' }}>{t.account_id ? accountNames[t.account_id] ?? '—' : 'unassigned'}</td>}
                    <td className="px-4 py-3 text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {tradeTimes(t.time, t.exit_time)}
                      {pieces > 1 && (
                        <span className="ml-1 whitespace-nowrap" style={{ color: 'var(--blue)' }}
                          title={`One position saved as ${pieces} trades (split fills). Stats and rule checks count it once.`}>· split</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-semibold">{t.symbol}</td>
                    <td className="px-4 py-3 capitalize text-xs" style={{ color: 'var(--text-muted)' }}>{t.asset_type}</td>
                    <td className="px-4 py-3">
                      <span className="text-xs font-semibold uppercase" style={{ color: t.side === 'long' ? 'var(--green)' : 'var(--red)' }}>{t.side}</span>
                    </td>
                    <td className="px-4 py-3">{price(t.entry_price)}</td>
                    <td className="px-4 py-3">{t.exit_price != null ? price(t.exit_price) : '—'}</td>
                    <td className="px-4 py-3" style={{ color: 'var(--text-muted)' }}>{t.entry_qty}</td>
                    <td className="px-4 py-3" style={{ color: 'var(--red)' }}>-${t.fees}</td>
                    <td className="px-4 py-3 font-semibold" style={{ color: isOpen ? 'var(--text-muted)' : (t.gross_pnl ?? 0) >= 0 ? 'var(--green)' : 'var(--red)' }}>{isOpen ? '—' : fmt(t.gross_pnl ?? 0)}</td>
                    <td className="px-4 py-3 font-semibold" style={{ color: isOpen ? 'var(--text-muted)' : win ? 'var(--green)' : be ? 'var(--text)' : 'var(--red)' }}>{isOpen ? '—' : fmt(pnl)}</td>
                    <td className="px-4 py-3">
                      {isOpen ? (
                        <span className="px-2 py-0.5 rounded text-xs font-semibold" style={{ background: 'color-mix(in srgb, var(--blue) 15%, transparent)', color: 'var(--blue)' }}>OPEN</span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-xs font-semibold" style={{ background: win ? 'var(--green-bg)' : be ? 'var(--bg-hover)' : 'var(--red-bg)', color: win ? 'var(--green)' : be ? 'var(--text)' : 'var(--red)' }}>
                          {win ? 'WIN' : be ? 'BE' : 'LOSS'}
                        </span>
                      )}
                      {broke && (
                        <span className="inline-flex align-middle ml-1.5" style={{ color: 'var(--red)' }}
                          title={`Broke a rule: ${broke.map(b => b.detail).join('; ')}`} aria-label={`Broke a rule: ${broke.map(b => b.detail).join('; ')}`}>
                          <ShieldAlert size={14} />
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-3" onClick={e => e.stopPropagation()}>
                      {canReplay && t.time && (
                        <Link prefetch={false} href={`/replay?day=${tradingDate(t.date, t.time)}&trade=${t.id}&kind=live`} title="Replay this trade on the chart"
                          className="inline-flex p-1.5 rounded-md hover:opacity-80" style={{ color: 'var(--text-muted)', border: '1px solid var(--border)' }}>
                          <PlayCircle size={14} />
                        </Link>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {showModal && <TradeModal onClose={() => setShowModal(false)} onSaved={() => router.refresh()} />}
      {editTrade && <TradeModal trade={editTrade} suggestedMistakes={suggestions.get(editTrade.id)} onClose={() => setEditTrade(null)} onSaved={() => { setEditTrade(null); router.refresh() }} onDeleted={() => { setEditTrade(null); router.refresh() }} />}
    </div>
  )
}
