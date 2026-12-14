// Intervals outside this range are treated as implausible (idle tabs, clock
// skew) and excluded from timing summaries.
export const MAX_PLAUSIBLE_MS = 10 * 60 * 1000

export const isPlausibleMs = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_PLAUSIBLE_MS

export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null
  const rank = (sorted.length - 1) * p
  const low = Math.floor(rank)
  const high = Math.ceil(rank)
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low)
}
