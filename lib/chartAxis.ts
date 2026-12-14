// Equity curves have one point per trade, so a day with several trades used to print
// its date several times along the x-axis. Instead the x-axis is the point's index,
// with a tick only at the first point of a day (thinned to `max` ticks), labelled
// "Oct 2" — and the tooltip names the day.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const shortDay = (d: string | undefined) => {
  if (!d || !/^\d{4}-\d{2}-\d{2}/.test(d)) return d ?? ''
  return `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`
}

export function dayTicks(dates: string[], max = 8): number[] {
  const firsts: number[] = []
  dates.forEach((d, i) => { if (i === 0 || d !== dates[i - 1]) firsts.push(i) })
  if (firsts.length <= max) return firsts
  const step = Math.ceil(firsts.length / max)
  return firsts.filter((_, k) => k % step === 0)
}

// Props for a recharts <XAxis> over `data` (points with a `date`), plus a tooltip label.
export function dayAxis(data: { date: string }[], max = 8) {
  const dates = data.map(p => p.date)
  return {
    xAxis: {
      dataKey: 'i',
      type: 'number' as const,
      domain: [0, Math.max(0, data.length - 1)] as [number, number],
      ticks: dayTicks(dates, max),
      tickFormatter: (i: number) => shortDay(dates[i]),
      allowDecimals: false,
    },
    label: (i: unknown) => dates[Number(i)] ?? '',
  }
}

export const withIndex = <T extends object>(data: T[]) => data.map((p, i) => ({ ...p, i }))
