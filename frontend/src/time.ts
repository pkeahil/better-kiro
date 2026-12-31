// Short "time ago" labels for the session list: now, 5m, 18h, 3d, 2w, 4mo, 1y.

const UNITS: [label: string, seconds: number][] = [
  ['y', 365 * 24 * 3600],
  ['mo', 30 * 24 * 3600],
  ['w', 7 * 24 * 3600],
  ['d', 24 * 3600],
  ['h', 3600],
  ['m', 60],
]

// Returns '' when there is no valid timestamp.
export function timeAgo(isoTimestamp: string | null, now: number): string {
  if (!isoTimestamp) return ''
  const time = Date.parse(isoTimestamp)
  if (Number.isNaN(time)) return ''

  const seconds = Math.max(0, (now - time) / 1000)
  for (const [label, size] of UNITS) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${label}`
  }
  return 'now'
}

// A length of time: "12s", "1m 14s", "1h 3m".
export function formatSeconds(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
}

// The full local date and time, for a tooltip.
export function fullDate(isoTimestamp: string | null): string {
  if (!isoTimestamp) return ''
  const time = Date.parse(isoTimestamp)
  return Number.isNaN(time) ? '' : new Date(time).toLocaleString()
}
