// One money format for the whole app: thousands separators, 2 decimals, sign first.
//   usd(-1596.8)       → "-$1,596.80"
//   signedUsd(1596.8)  → "+$1,596.80"   (P&L)
//   negUsd(160.16)     → "-$160.16"     (a cost given as a positive number; 0 → "$0.00")
//   axisUsd(-1250)     → "-$1,250"      (chart ticks)
const two = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

// Rounds first so -0.004 doesn't print as "-$0.00".
const parts = (n: number) => {
  const r = Math.round((Number(n) || 0) * 100) / 100
  return { neg: r < 0, abs: two.format(Math.abs(r)) }
}

export const usd = (n: number) => {
  const { neg, abs } = parts(n)
  return `${neg ? '-' : ''}$${abs}`
}

export const signedUsd = (n: number) => {
  const { neg, abs } = parts(n)
  return `${neg ? '-' : '+'}$${abs}`
}

export const negUsd = (cost: number) => {
  const { abs } = parts(Math.abs(cost))
  return abs === '0.00' ? '$0.00' : `-$${abs}`
}

export const axisUsd = (v: number) => {
  const n = Number(v) || 0
  const abs = whole.format(Math.abs(Math.round(n)))
  return `${n < 0 && abs !== '0' ? '-' : ''}$${abs}`
}

// A price: separators, at least 2 decimals, up to 4 (ticks like 0.25 / 0.0001).
const priceFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
export const price = (n: number) => `$${priceFmt.format(Number(n))}`

// A trade's start and end: "04:30→06:30", just "04:30" with no exit time, "—" with no start.
export const tradeTimes = (time: string | null | undefined, exitTime: string | null | undefined) =>
  time ? `${time.slice(0, 5)}${exitTime ? `→${exitTime.slice(0, 5)}` : ''}` : '—'
