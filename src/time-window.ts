/**
 * The time window of a query.
 *
 * A window is either a moment in time (an ISO timestamp) or a length of time before now
 * (`30m`, `24h`, `7d`).
 */

const WINDOW_PATTERN = /^(\d+)(s|m|h|d|w)$/

const UNIT_MILLISECONDS: Readonly<Record<string, number>> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
}

/**
 * The moment the window starts, or undefined when the value is neither a timestamp nor a window.
 */
export function parseSince(value: string, now: Date): Date | undefined {
  const trimmed = value.trim()
  const window = WINDOW_PATTERN.exec(trimmed)
  if (window) {
    const amount = Number.parseInt(window[1], 10)
    const unit = UNIT_MILLISECONDS[window[2]]
    return new Date(now.getTime() - amount * unit)
  }
  const moment = new Date(trimmed)
  if (Number.isNaN(moment.getTime())) return undefined
  return moment
}
