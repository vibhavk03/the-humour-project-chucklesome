// Rating counts are heavily skewed, so the slider snaps to roughly
// logarithmic steps rather than moving linearly.
const RATING_STEPS = [0, 1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000]

/** Slider stops up to the first step that covers the largest count. */
export function getRatingSliderSteps(counts: Record<number, number>): number[] {
  const max = Math.max(0, ...Object.values(counts))
  const last = RATING_STEPS.findIndex(step => step >= max)
  return RATING_STEPS.slice(0, last === -1 ? RATING_STEPS.length : Math.max(last + 1, 2))
}

export function filterStudiesByRatingCount<T extends { id: number }>(
  studies: T[], counts: Record<number, number>, minimum: number
): T[] {
  if (minimum === 0) return studies
  // Missing counts are unknown, rather than zero.
  return studies.filter(study => counts[study.id] !== undefined && counts[study.id] >= minimum)
}
