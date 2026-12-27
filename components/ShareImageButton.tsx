'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Image as ImageIcon, X, Download, Copy, Share2 } from 'lucide-react'
import { shareCardModel, shareFileName, type ShareCardModel } from '@/lib/shareCard'
import type { CompareTrade } from '@/lib/compare'

const W = 1200
const H = 675
const SCALE = 2
const GREEN = '#4ade80'
const RED = '#f87171'
const TEXT = '#f3f4f6'
const MUTED = '#9ca3af'
const FAINT = 'rgba(255,255,255,0.08)'

// Largest font size (down to `min`) at which `text` fits in `maxWidth`.
function fit(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, min: number, maxWidth: number, family: string) {
  let s = size
  ctx.font = `${weight} ${s}px ${family}`
  while (s > min && ctx.measureText(text).width > maxWidth) { s -= 2; ctx.font = `${weight} ${s}px ${family}` }
  return s
}

export function drawCard(canvas: HTMLCanvasElement, m: ShareCardModel, family: string) {
  canvas.width = W * SCALE
  canvas.height = H * SCALE
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(SCALE, SCALE)
  const bg = ctx.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#0b0f17')
  bg.addColorStop(1, '#141b2b')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)
  ctx.textBaseline = 'top'
  const pad = 64
  const tone = m.headlineTone === 'up' ? GREEN : m.headlineTone === 'down' ? RED : TEXT

  // Range label, headline, sub-line.
  ctx.fillStyle = MUTED
  fit(ctx, m.label, 500, 28, 18, W - 2 * pad, family)
  ctx.fillText(m.label, pad, pad)
  ctx.fillStyle = tone
  fit(ctx, m.headline, 700, 104, 48, W - 2 * pad, family)
  ctx.fillText(m.headline, pad, pad + 44)
  ctx.fillStyle = MUTED
  ctx.font = `400 24px ${family}`
  ctx.fillText(m.sub, pad, pad + 160)

  // Stats: two columns on the left.
  const top = 280
  m.cells.forEach((c, i) => {
    const x = pad + (i % 2) * 240
    const y = top + Math.floor(i / 2) * 92
    ctx.fillStyle = MUTED
    ctx.font = `400 20px ${family}`
    ctx.fillText(c.label, x, y)
    ctx.fillStyle = TEXT
    fit(ctx, c.value, 700, 36, 20, 220, family)
    ctx.fillText(c.value, x, y + 28)
  })

  // Equity curve (no axis values, so it's safe with amounts hidden).
  const box = { x: 600, y: top, w: W - pad - 600, h: 190 }
  ctx.fillStyle = MUTED
  ctx.font = `400 20px ${family}`
  ctx.fillText('Equity', box.x, box.y - 30)
  const pts = [0, ...m.curve]
  if (pts.length > 1) {
    const lo = Math.min(...pts), hi = Math.max(...pts)
    const span = hi - lo || 1
    const X = (i: number) => box.x + (i / (pts.length - 1)) * box.w
    const Y = (v: number) => box.y + box.h - ((v - lo) / span) * box.h
    if (lo < 0 && hi > 0) {
      ctx.strokeStyle = FAINT
      ctx.setLineDash([6, 6])
      ctx.beginPath(); ctx.moveTo(box.x, Y(0)); ctx.lineTo(box.x + box.w, Y(0)); ctx.stroke()
      ctx.setLineDash([])
    }
    const line = pts[pts.length - 1] >= 0 ? GREEN : RED
    const fill = ctx.createLinearGradient(0, box.y, 0, box.y + box.h)
    fill.addColorStop(0, line === GREEN ? 'rgba(74,222,128,0.28)' : 'rgba(248,113,113,0.28)')
    fill.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.beginPath()
    pts.forEach((v, i) => (i === 0 ? ctx.moveTo(X(i), Y(v)) : ctx.lineTo(X(i), Y(v))))
    ctx.lineTo(X(pts.length - 1), box.y + box.h)
    ctx.lineTo(X(0), box.y + box.h)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    ctx.beginPath()
    pts.forEach((v, i) => (i === 0 ? ctx.moveTo(X(i), Y(v)) : ctx.lineTo(X(i), Y(v))))
    ctx.strokeStyle = line
    ctx.lineWidth = 4
    ctx.lineJoin = 'round'
    ctx.stroke()
  }

  // Daily P&L bars.
  const bars = { x: 600, y: top + 240, w: W - pad - 600, h: 80 }
  if (m.days.length > 0) {
    ctx.fillStyle = MUTED
    ctx.font = `400 20px ${family}`
    ctx.fillText('Daily P&L', bars.x, bars.y - 30)
    const maxAbs = Math.max(...m.days.map(Math.abs)) || 1
    const slot = bars.w / m.days.length
    const bw = Math.max(2, Math.min(36, slot * 0.7))
    const mid = bars.y + bars.h / 2
    m.days.forEach((p, i) => {
      const h = Math.max(2, (Math.abs(p) / maxAbs) * (bars.h / 2))
      ctx.fillStyle = p >= 0 ? GREEN : RED
      ctx.fillRect(bars.x + i * slot + (slot - bw) / 2, p >= 0 ? mid - h : mid, bw, h)
    })
  }

  // Footer.
  ctx.fillStyle = FAINT
  ctx.fillRect(pad, H - 72, W - 2 * pad, 1)
  ctx.fillStyle = MUTED
  ctx.font = `600 20px ${family}`
  ctx.fillText('Trading Journal', pad, H - 52)
}

const toBlob = (canvas: HTMLCanvasElement) => new Promise<Blob | null>(res => canvas.toBlob(res, 'image/png'))

// "Share image": draws the range's stats as a PNG to download, copy or share. Hide $
// amounts keeps the shape (equity curve, green/red days, win rate) without dollars.
export default function ShareImageButton({ trades, label, buttonLabel = 'Share image' }: {
  trades: CompareTrade[]
  label: string
  buttonLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [hide, setHide] = useState(false)
  const [img, setImg] = useState<{ url: string; blob: Blob } | null>(null)
  const [note, setNote] = useState('')
  const [canShare, setCanShare] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const urlRef = useRef<string | null>(null)
  const titleId = useId()

  // Draw whenever the dialog is open and the inputs change. The previous preview stays
  // up until the new one is ready (no blank flash when toggling Hide $ amounts).
  useEffect(() => {
    if (!open) return
    let cancelled = false
    ;(async () => {
      await document.fonts?.ready
      const canvas = document.createElement('canvas')
      const family = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif'
      drawCard(canvas, shareCardModel(trades, label, hide), family)
      const blob = await toBlob(canvas)
      if (cancelled || !blob) return
      const url = URL.createObjectURL(blob)
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
      urlRef.current = url
      setImg({ url, blob })
      const file = new File([blob], shareFileName(label), { type: 'image/png' })
      setCanShare(typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] }))
    })()
    return () => { cancelled = true }
  }, [open, hide, trades, label])
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current) }, [])

  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  function download() {
    if (!img) return
    const a = document.createElement('a')
    a.href = img.url
    a.download = shareFileName(label)
    a.click()
  }

  async function copy() {
    if (!img) return
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': img.blob })])
      setNote('Image copied — paste it anywhere.')
    } catch {
      setNote("This browser can't copy images — use Download instead.")
    }
  }

  async function share() {
    if (!img) return
    try {
      await navigator.share({ files: [new File([img.blob], shareFileName(label), { type: 'image/png' })], title: label })
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') setNote("Couldn't open the share sheet — use Download instead.")
    }
  }

  const btn = { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)' }
  return (
    <>
      <button type="button" onClick={() => { setImg(null); setOpen(true); setNote('') }}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm" style={{ ...btn, color: 'var(--text-muted)' }}>
        <ImageIcon size={14} /> {buttonLabel}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.7)' }}
          onClick={e => { if (e.target === e.currentTarget) setOpen(false) }}>
          <div role="dialog" aria-modal="true" aria-labelledby={titleId}
            className="w-full max-w-3xl rounded-xl p-5 space-y-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <div className="flex items-center justify-between gap-2">
              <h2 id={titleId} className="text-base font-semibold">Share image · {label}</h2>
              <button ref={closeRef} type="button" aria-label="Close" onClick={() => setOpen(false)} className="p-1 rounded hover:opacity-70">
                <X size={18} />
              </button>
            </div>
            <div className="rounded-lg overflow-hidden" style={{ aspectRatio: `${W} / ${H}`, background: '#0b0f17' }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview, not an optimizable asset */}
              {img && <img src={img.url} alt={`P&L summary image for ${label}`} className="w-full h-full object-contain" />}
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={hide} onChange={e => { setHide(e.target.checked); setNote('') }} />
              Hide $ amounts
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={download} disabled={!img} className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50"
                style={{ background: 'var(--accent)', color: '#000' }}>
                <Download size={14} /> Download PNG
              </button>
              <button type="button" onClick={copy} disabled={!img} className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm disabled:opacity-50" style={btn}>
                <Copy size={14} /> Copy image
              </button>
              {canShare && (
                <button type="button" onClick={share} disabled={!img} className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm disabled:opacity-50" style={btn}>
                  <Share2 size={14} /> Share…
                </button>
              )}
            </div>
            {note && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{note}</p>}
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No account names, numbers or symbols are on the image.</p>
          </div>
        </div>
      )}
    </>
  )
}
