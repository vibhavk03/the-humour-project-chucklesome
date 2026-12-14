import { supabase } from '@/utils/supabase/client'
import type { Database } from '@/types/supabase'

type VoteRow = Database['public']['Tables']['study_caption_vote_events']['Row']
export type StudyRating = Pick<VoteRow,
  'id' | 'caption_id' | 'profile_id' | 'study_caption_mapping_id' | 'vote_value' | 'created_datetime_utc'> &
  Partial<Pick<VoteRow, 'time_to_vote_ms'>>
// A participant moving past a caption, whether they liked it or skipped it.
export type StudyView = Pick<Database['public']['Tables']['study_caption_navigation_events']['Row'],
  'caption_id' | 'profile_id' | 'study_caption_mapping_id'> &
  Partial<Pick<Database['public']['Tables']['study_caption_navigation_events']['Row'], 'time_to_next_caption_ms'>>
export type ResultCaption = {
  id: number
  caption_id: string
  captions: {
    content: string | null
    humor_flavor_id: number | null
    humor_flavors: { slug: string } | null
    metadata?: Database['public']['Tables']['captions']['Row']['metadata']
    image_id?: string
    images?: { url: string | null; image_description: string | null } | null
  } | null
}
export type CaptionResult = {
  captionId: string
  content: string
  imageId: string | null
  imageUrl: string | null
  imageDescription: string | null
  flavor: string
  totalRatings: number
  // Share of ratings given that were Funny (used by the overview distribution).
  funnyPercent: number | null
  // Leaderboard metrics use everyone who saw the caption as the denominator.
  // Participants can only like or skip, so a view without a Funny rating
  // (a skip, or a historical Not funny rating) counts as Not funny.
  viewers: number
  funny: number
  notFunny: number
  funnyOfViewersPercent: number | null
  attribution: FlavorAttribution
}

export type FlavorSource = 'direct' | 'imported' | 'unknown'
export type FlavorAttribution = {
  key: string
  source: FlavorSource
  label: string
  flavorId: number | null
  importedId: string | null
}
type RatingDistribution = Array<{ value: string; label: string; count: number; percent: number }>
export type FlavorSummary = {
  attribution: FlavorAttribution
  captions: number
  ratedCaptions: number
  coveragePercent: number
  uniqueParticipants: number
  totalRatings: number
  // Same definition as the leaderboard: Funny ratings ÷ everyone who saw a caption.
  funnyOfViewersPercent: number | null
  distribution: RatingDistribution
}

// Imported IDs belong to the source dataset. Never join them to this project's
// flavor IDs or merge their labels with directly recorded flavor groups.
export function resolveStudyFlavor(caption: ResultCaption['captions']): FlavorAttribution {
  if (caption?.humor_flavor_id != null) {
    return { key: `direct:${caption.humor_flavor_id}`, source: 'direct',
      label: caption.humor_flavors?.slug || `Flavor ${caption.humor_flavor_id}`,
      flavorId: caption.humor_flavor_id, importedId: null }
  }
  const metadata = caption?.metadata
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const name = typeof metadata.flavor_name === 'string' ? metadata.flavor_name.trim() : ''
    const rawId = metadata.flavor_id
    const importedId = (typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId > 0) ||
      (typeof rawId === 'string' && /^[1-9]\d*$/.test(rawId.trim())) ? String(rawId).trim() : null
    if (name || importedId) {
      return { key: `imported:${JSON.stringify([name || null, importedId])}`, source: 'imported',
        label: name || `Imported flavor ${importedId}`, flavorId: null, importedId }
    }
  }
  return { key: 'unknown', source: 'unknown', label: 'Unknown', flavorId: null, importedId: null }
}

export const STUDY_RATING_CHOICES = [
  { value: 'funny', label: 'Funny' },
  { value: 'not funny', label: 'Not funny' },
] as const

// The voting experience is binary. Normalize the older enum labels on read so
// historical records use the same two categories without rewriting saved data.
export function studyRatingCategory(value: string): 'funny' | 'not funny' | null {
  switch (value.trim().toLowerCase()) {
    case 'funny':
    case 'very funny':
      return 'funny'
    case 'not funny':
    case 'not funny at all':
    case 'not very funny':
    case 'meh':
    case 'didnt get it':
    case "didn't get it":
      return 'not funny'
    default:
      return null
  }
}

export type StudyAnalyticsInputs = {
  captions: ResultCaption[]
  ratings: StudyRating[]
  participationIds: string[] | null
  views: StudyView[] | null
}

export type StudyAnalytics = {
  rows: CaptionResult[]
  // false when navigation events could not be loaded: viewers then only counts raters.
  viewsAvailable: boolean
  opportunities: {
    availableCaptions: number
    observedParticipants: number
    participationAvailable: boolean
    potentialRatings: number | null
    ratingsGiven: number
    funnyRatings: number
    notFunnyRatings: number
    otherRatings: number
    potentialUnrated: number | null
    ratingCoveragePercent: number | null
    funnyOfPotentialPercent: number | null
    funnyOfRatedPercent: number | null
  }
  flavors: {
    coverage: Array<{ source: FlavorSource; captions: number; percent: number | null }>
    groups: FlavorSummary[]
  }
  overview: {
    uniqueParticipants: number
    totalRatings: number
    totalCaptions: number
    ratedCaptions: number
    coveragePercent: number | null
    ratingsPerCaption: { average: number | null; median: number | null; min: number | null; max: number | null }
    distribution: RatingDistribution
  }
}

// Events are scoped through their mapping, rather than through the caption:
// a caption can occur in multiple studies. Collapse across duplicate mappings.
function inStudy(captions: ResultCaption[]) {
  const mappings = new Map(captions.map(caption => [caption.id, caption.caption_id]))
  return (event: { study_caption_mapping_id: number | null; caption_id: string }) =>
    event.study_caption_mapping_id !== null && mappings.get(event.study_caption_mapping_id) === event.caption_id
}

function latestStudyRatings(captions: ResultCaption[], ratings: StudyRating[]): StudyRating[] {
  const belongs = inStudy(captions)
  const latest = new Map<string, Map<string, StudyRating>>()
  for (const rating of ratings) {
    if (!belongs(rating)) continue
    const participants = latest.get(rating.caption_id) ?? new Map<string, StudyRating>()
    const previous = participants.get(rating.profile_id)
    const time = Date.parse(rating.created_datetime_utc)
    const previousTime = previous ? Date.parse(previous.created_datetime_utc) : -Infinity
    if (!previous || time > previousTime || (time === previousTime && rating.id > previous.id)) {
      participants.set(rating.profile_id, rating)
    }
    latest.set(rating.caption_id, participants)
  }
  return [...latest.values()].flatMap(participants => [...participants.values()])
}

function leaderboardFromLatest(captions: ResultCaption[], ratings: StudyRating[], views: StudyView[]): CaptionResult[] {
  const byCaption = new Map<string, StudyRating[]>()
  const viewersByCaption = new Map<string, Set<string>>()
  const addViewer = (captionId: string, profileId: string) => {
    const viewers = viewersByCaption.get(captionId) ?? new Set<string>()
    viewers.add(profileId)
    viewersByCaption.set(captionId, viewers)
  }
  for (const rating of ratings) {
    const votes = byCaption.get(rating.caption_id) ?? []
    votes.push(rating)
    byCaption.set(rating.caption_id, votes)
    // Anyone who rated a caption saw it, even if no navigation event was logged.
    addViewer(rating.caption_id, rating.profile_id)
  }
  const belongs = inStudy(captions)
  for (const view of views) if (belongs(view)) addViewer(view.caption_id, view.profile_id)
  const uniqueCaptions = new Map(captions.map(caption => [caption.caption_id, caption]))
  return [...uniqueCaptions.values()].map(caption => {
    const votes = byCaption.get(caption.caption_id) ?? []
    const funny = votes.filter(vote => studyRatingCategory(vote.vote_value) === 'funny').length
    const viewers = viewersByCaption.get(caption.caption_id)?.size ?? 0
    const notFunny = viewers - funny
    const attribution = resolveStudyFlavor(caption.captions)
    return {
      captionId: caption.caption_id,
      content: caption.captions?.content ?? 'Caption unavailable',
      imageId: caption.captions?.image_id ?? null,
      imageUrl: caption.captions?.images?.url ?? null,
      imageDescription: caption.captions?.images?.image_description ?? null,
      flavor: attribution.label,
      attribution,
      totalRatings: votes.length,
      funnyPercent: votes.length ? funny / votes.length * 100 : null,
      viewers,
      funny,
      notFunny,
      funnyOfViewersPercent: viewers ? funny / viewers * 100 : null,
    }
  }).sort((a, b) => (b.funnyPercent ?? -1) - (a.funnyPercent ?? -1) ||
    b.totalRatings - a.totalRatings || a.captionId.localeCompare(b.captionId))
}

export function buildStudyLeaderboard(captions: ResultCaption[], ratings: StudyRating[], views: StudyView[] = []): CaptionResult[] {
  return leaderboardFromLatest(captions, latestStudyRatings(captions, ratings), views)
}

export type StudyLeaderboardSort = 'split' | 'views' | 'funny' | 'notFunny'

export const STUDY_SORT_OPTIONS: Array<{ value: StudyLeaderboardSort; label: string; description: string }> = [
  { value: 'funny', label: 'Most funny', description: 'Highest share of viewers rating it Funny.' },
  { value: 'notFunny', label: 'Most not funny', description: 'Highest share of viewers skipping it.' },
  { value: 'views', label: 'Most viewed', description: 'Seen by the most participants.' },
  { value: 'split', label: 'Most split', description: 'Captions people disagreed on most.' },
]


export const STUDY_MIN_VIEW_OPTIONS = [1, 5, 10, 20] as const

const notFunnyPercent = (row: CaptionResult) => row.viewers ? row.notFunny / row.viewers * 100 : -1
// Distance from a 50/50 split; unseen captions sort last.
const splitDistance = (row: CaptionResult) => row.funnyOfViewersPercent === null ? Infinity : Math.abs(row.funnyOfViewersPercent - 50)

// Client-side, since every event for the study is already loaded. Ties end on caption ID.
export function sortStudyLeaderboard(rows: CaptionResult[], sort: StudyLeaderboardSort): CaptionResult[] {
  const compare = {
    split: (a: CaptionResult, b: CaptionResult) => (splitDistance(a) - splitDistance(b) || b.viewers - a.viewers) || 0,
    views: (a: CaptionResult, b: CaptionResult) =>
      b.viewers - a.viewers || (b.funnyOfViewersPercent ?? -1) - (a.funnyOfViewersPercent ?? -1),
    funny: (a: CaptionResult, b: CaptionResult) =>
      (b.funnyOfViewersPercent ?? -1) - (a.funnyOfViewersPercent ?? -1) || b.viewers - a.viewers,
    notFunny: (a: CaptionResult, b: CaptionResult) => notFunnyPercent(b) - notFunnyPercent(a) || b.viewers - a.viewers,
  }[sort]
  return [...rows].sort((a, b) => compare(a, b) || a.captionId.localeCompare(b.captionId))
}

function ratingDistribution(ratings: StudyRating[]): RatingDistribution {
  const totalRatings = ratings.length
  const distribution = STUDY_RATING_CHOICES.map(choice => ({
    ...choice, count: ratings.filter(rating => studyRatingCategory(rating.vote_value) === choice.value).length,
  }))
  const unrecognized = totalRatings - distribution.reduce((total, choice) => total + choice.count, 0)
  const buckets: Array<{ value: string; label: string; count: number }> = [...distribution]
  // Preserve unexpected stored values in the denominator and make them visible.
  if (unrecognized > 0) buckets.push({ value: 'other', label: 'Other / unrecognized', count: unrecognized })
  return buckets.map(choice => ({ ...choice, percent: totalRatings ? choice.count / totalRatings * 100 : 0 }))
}

// Participation IDs add recorded starters who have not submitted any ratings.
// null means participation could not be loaded; do not invent a denominator.
// views: navigation events (likes and skips); null means they could not be loaded.
export function buildStudyAnalytics(captions: ResultCaption[], ratings: StudyRating[],
  participationIds: string[] | null = [], views: StudyView[] | null = [],
  excludeProfileIds?: ReadonlySet<string>): StudyAnalytics {
  if (excludeProfileIds?.size) {
    // Drop excluded participants everywhere so every figure stays consistent.
    const keep = (row: { profile_id: string }) => !excludeProfileIds.has(row.profile_id)
    ratings = ratings.filter(keep)
    views = views === null ? null : views.filter(keep)
    participationIds = participationIds === null ? null : participationIds.filter(id => !excludeProfileIds.has(id))
  }
  const latest = latestStudyRatings(captions, ratings)
  const rows = leaderboardFromLatest(captions, latest, views ?? [])
  const counts = rows.map(row => row.totalRatings).sort((a, b) => a - b)
  const totalRatings = latest.length
  const participants = new Set([...latest.map(rating => rating.profile_id), ...(participationIds ?? [])])
  const potentialRatings = rows.length === 0 ? 0 : participationIds === null ? null : rows.length * participants.size
  const funnyRatings = latest.filter(rating => studyRatingCategory(rating.vote_value) === 'funny').length
  const notFunnyRatings = latest.filter(rating => studyRatingCategory(rating.vote_value) === 'not funny').length
  const ratedCaptions = counts.filter(count => count > 0).length
  const groups = new Map<string, { attribution: FlavorAttribution; rows: CaptionResult[]; ratings: StudyRating[] }>()
  const groupByCaption = new Map<string, string>()
  for (const row of rows) {
    const group = groups.get(row.attribution.key) ?? { attribution: row.attribution, rows: [], ratings: [] }
    group.rows.push(row)
    groups.set(row.attribution.key, group)
    groupByCaption.set(row.captionId, row.attribution.key)
  }
  for (const rating of latest) groups.get(groupByCaption.get(rating.caption_id)!)!.ratings.push(rating)
  const flavorGroups: FlavorSummary[] = [...groups.values()].map(group => {
    const rated = group.rows.filter(row => row.totalRatings > 0).length
    const viewers = group.rows.reduce((sum, row) => sum + row.viewers, 0)
    const funny = group.rows.reduce((sum, row) => sum + row.funny, 0)
    return { attribution: group.attribution, captions: group.rows.length, ratedCaptions: rated,
      coveragePercent: rated / group.rows.length * 100,
      uniqueParticipants: new Set(group.ratings.map(rating => rating.profile_id)).size,
      totalRatings: group.ratings.length, funnyOfViewersPercent: viewers ? funny / viewers * 100 : null,
      distribution: ratingDistribution(group.ratings) }
  }).sort((a, b) => b.captions - a.captions || a.attribution.key.localeCompare(b.attribution.key))
  const coverage = (['direct', 'imported', 'unknown'] as const).map(source => {
    const count = rows.filter(row => row.attribution.source === source).length
    return { source, captions: count, percent: rows.length ? count / rows.length * 100 : null }
  })
  const middle = Math.floor(counts.length / 2)
  return {
    rows,
    viewsAvailable: views !== null,
    opportunities: {
      availableCaptions: rows.length,
      observedParticipants: participants.size,
      participationAvailable: participationIds !== null,
      potentialRatings,
      ratingsGiven: totalRatings,
      funnyRatings,
      notFunnyRatings,
      otherRatings: totalRatings - funnyRatings - notFunnyRatings,
      potentialUnrated: potentialRatings === null ? null : potentialRatings - totalRatings,
      ratingCoveragePercent: potentialRatings ? totalRatings / potentialRatings * 100 : null,
      funnyOfPotentialPercent: potentialRatings ? funnyRatings / potentialRatings * 100 : null,
      funnyOfRatedPercent: totalRatings ? funnyRatings / totalRatings * 100 : null,
    },
    flavors: { coverage, groups: flavorGroups },
    overview: {
      uniqueParticipants: new Set(latest.map(rating => rating.profile_id)).size,
      totalRatings,
      totalCaptions: rows.length,
      ratedCaptions,
      coveragePercent: rows.length ? ratedCaptions / rows.length * 100 : null,
      ratingsPerCaption: {
        average: counts.length ? totalRatings / counts.length : null,
        median: counts.length ? (counts.length % 2 ? counts[middle] : (counts[middle - 1] + counts[middle]) / 2) : null,
        min: counts[0] ?? null,
        max: counts.at(-1) ?? null,
      },
      distribution: ratingDistribution(latest),
    },
  }
}

const PAGE_SIZE = 500

/**
 * Funny ratings vs. everyone who saw a caption, across every study it appears in.
 * Same definition as the leaderboard: a view is one participant in one study, a
 * rater always counts as a viewer, and only each participant's latest rating counts.
 */
export function captionFunnyStats(
  ratings: Array<Pick<StudyRating, 'id' | 'profile_id' | 'study_caption_mapping_id' | 'vote_value' | 'created_datetime_utc'>>,
  views: Array<Pick<StudyView, 'profile_id' | 'study_caption_mapping_id'>>,
): { funny: number; viewers: number } {
  const key = (row: { profile_id: string; study_caption_mapping_id: number | null }) =>
    `${row.profile_id}\u0000${row.study_caption_mapping_id}`
  const viewers = new Set(views.filter(view => view.study_caption_mapping_id !== null).map(key))
  const latest = new Map<string, (typeof ratings)[number]>()
  for (const rating of ratings) {
    if (rating.study_caption_mapping_id === null) continue
    const k = key(rating)
    viewers.add(k)
    const previous = latest.get(k)
    const newer = !previous || Date.parse(rating.created_datetime_utc) > Date.parse(previous.created_datetime_utc) ||
      (rating.created_datetime_utc === previous.created_datetime_utc && rating.id > previous.id)
    if (newer) latest.set(k, rating)
  }
  const funny = [...latest.values()].filter(rating => studyRatingCategory(rating.vote_value) === 'funny').length
  return { funny, viewers: viewers.size }
}

export const StudyResultsService = {
  async getCaptionFunnyStats(captionId: string, signal: AbortSignal): Promise<{ funny: number; viewers: number }> {
    if (!supabase) throw new Error('Supabase is not configured.')
    const client = supabase
    const ratings: StudyRating[] = []
    for (let offset = 0; ; offset += PAGE_SIZE) {
      signal.throwIfAborted()
      const { data, error } = await client.from('study_caption_vote_events')
        .select('id, caption_id, profile_id, study_caption_mapping_id, vote_value, created_datetime_utc')
        .eq('caption_id', captionId).order('id').range(offset, offset + PAGE_SIZE - 1).abortSignal(signal)
      if (error) throw new Error(`Could not load ratings: ${error.message}`)
      ratings.push(...(data ?? []))
      if (!data || data.length < PAGE_SIZE) break
    }
    const views: StudyView[] = []
    for (let offset = 0; ; offset += PAGE_SIZE) {
      signal.throwIfAborted()
      const { data, error } = await client.from('study_caption_navigation_events')
        .select('caption_id, profile_id, study_caption_mapping_id')
        .eq('caption_id', captionId).order('id').range(offset, offset + PAGE_SIZE - 1).abortSignal(signal)
      if (error) throw new Error(`Could not load views: ${error.message}`)
      views.push(...(data ?? []))
      if (!data || data.length < PAGE_SIZE) break
    }
    return captionFunnyStats(ratings, views)
  },
  async getEventCounts(studyIds: number[], signal: AbortSignal): Promise<Record<number, number>> {
    if (!supabase) throw new Error('Supabase is not configured.')
    const client = supabase
    const ids = [...new Set(studyIds)]
    if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error('Invalid study ID.')
    const counts: Record<number, number> = Object.fromEntries(ids.map(id => [id, 0]))
    // One request per page of caption mappings, each carrying a server-side
    // count of its vote events (index-backed), instead of one exact COUNT per
    // study. Chunk the IDs so the filter stays well inside URL length limits.
    for (let start = 0; start < ids.length; start += 200) {
      const chunk = ids.slice(start, start + 200)
      for (let offset = 0; ; offset += PAGE_SIZE) {
        signal.throwIfAborted()
        const { data, error } = await client.from('study_caption_mappings')
          .select('id, study_id, study_caption_vote_events(count)')
          .in('study_id', chunk).order('id').range(offset, offset + PAGE_SIZE - 1).abortSignal(signal)
        if (error) throw new Error(`Could not load rating counts: ${error.message}`)
        for (const row of data ?? []) {
          const count = row.study_caption_vote_events?.[0]?.count
          if (typeof count !== 'number') throw new Error('The database did not return a rating count.')
          counts[row.study_id] += count
        }
        if (!data || data.length < PAGE_SIZE) break
      }
    }
    signal.throwIfAborted()
    return counts
  },
  async get(studyId: number, signal: AbortSignal): Promise<CaptionResult[]> {
    return (await StudyResultsService.getAnalytics(studyId, signal)).rows
  },
  async getAnalytics(studyId: number, signal: AbortSignal): Promise<StudyAnalytics> {
    const { captions, ratings, participationIds, views } = await StudyResultsService.getAnalyticsInputs(studyId, signal)
    return buildStudyAnalytics(captions, ratings, participationIds, views)
  },
  // Raw inputs, so the page can rebuild analytics (e.g. excluding participants) without refetching.
  async getAnalyticsInputs(studyId: number, signal: AbortSignal): Promise<StudyAnalyticsInputs> {
    if (!Number.isSafeInteger(studyId) || studyId <= 0) throw new Error('Invalid study ID.')
    if (!supabase) throw new Error('Supabase is not configured.')
    const captions: ResultCaption[] = []
    // Fetch all pages; Supabase's row limit must not silently truncate results.
    for (let offset = 0; ; offset += PAGE_SIZE) {
      signal.throwIfAborted()
      const { data, error } = await supabase.from('study_caption_mappings')
        .select('id, caption_id, captions(content, image_id, images(url, image_description), humor_flavor_id, metadata, humor_flavors:humor_flavor_id(slug))')
        .eq('study_id', studyId).order('id').range(offset, offset + PAGE_SIZE - 1).abortSignal(signal)
      if (error) throw new Error(`Could not load study captions: ${error.message}`)
      captions.push(...(data ?? []))
      if (!data || data.length < PAGE_SIZE) break
    }
    if (!captions.length) return { captions: [], ratings: [], participationIds: null, views: [] }
    const ratings: StudyRating[] = []
    for (let offset = 0; ; offset += PAGE_SIZE) {
      signal.throwIfAborted()
      const { data, error } = await supabase.from('study_caption_vote_events')
        .select('id, caption_id, profile_id, study_caption_mapping_id, vote_value, created_datetime_utc, time_to_vote_ms, study_caption_mappings!inner(study_id)')
        .eq('study_caption_mappings.study_id', studyId)
        .order('id').range(offset, offset + PAGE_SIZE - 1).abortSignal(signal)
      if (error) throw new Error(`Could not load study ratings: ${error.message}`)
      ratings.push(...(data ?? []))
      if (!data || data.length < PAGE_SIZE) break
    }
    let participationIds: string[] | null = []
    try {
      for (let offset = 0; ; offset += PAGE_SIZE) {
        signal.throwIfAborted()
        const { data, error } = await supabase.from('study_participations')
          .select('profile_id').eq('study_id', studyId).order('profile_id')
          .range(offset, offset + PAGE_SIZE - 1).abortSignal(signal)
        if (error) throw error
        participationIds.push(...(data ?? []).map(row => row.profile_id))
        if (!data || data.length < PAGE_SIZE) break
      }
    } catch {
      // Existing results stay useful when optional participation data is missing.
      // An unsuccessful read must not masquerade as an empty participant cohort.
      participationIds = null
    }
    let views: StudyView[] | null = []
    try {
      for (let offset = 0; ; offset += PAGE_SIZE) {
        signal.throwIfAborted()
        const { data, error } = await supabase.from('study_caption_navigation_events')
          .select('caption_id, profile_id, study_caption_mapping_id, time_to_next_caption_ms, study_caption_mappings!inner(study_id)')
          .eq('study_caption_mappings.study_id', studyId)
          .order('id').range(offset, offset + PAGE_SIZE - 1).abortSignal(signal)
        if (error) throw error
        views.push(...(data ?? []))
        if (!data || data.length < PAGE_SIZE) break
      }
    } catch {
      signal.throwIfAborted()
      // Without navigation events, viewers falls back to participants who rated.
      views = null
    }
    signal.throwIfAborted()
    return { captions, ratings, participationIds, views }
  },
}
