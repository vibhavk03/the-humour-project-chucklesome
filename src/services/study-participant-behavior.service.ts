import { supabase } from '@/utils/supabase/client'
import type { Database } from '@/types/supabase'
import { studyRatingCategory } from '@/services/study-results.service'
import { flagCarelessParticipants, type CarelessParticipant } from '@/services/study-careless'
import { MAX_PLAUSIBLE_MS, percentile } from '@/utils/study-timing'

export { MAX_PLAUSIBLE_MS, percentile }

export type FlaggedParticipant = CarelessParticipant & { name: string | null; email: string | null }

type Tables = Database['public']['Tables']
export type InputMethod = Database['public']['Enums']['study_vote_input_method']
export const INPUT_METHODS: InputMethod[] = ['button', 'swipe', 'keyboard', 'unknown']

export type BehaviorMapping = { id: number; caption_id: string }
export type BehaviorVote = Pick<Tables['study_caption_vote_events']['Row'],
  'id' | 'caption_id' | 'profile_id' | 'study_caption_mapping_id' | 'vote_value' |
  'created_datetime_utc' | 'time_to_vote_ms' | 'input_method' | 'session_id'>
export type BehaviorNavigation = Pick<Tables['study_caption_navigation_events']['Row'],
  'id' | 'caption_id' | 'profile_id' | 'study_caption_mapping_id' | 'time_to_next_caption_ms' | 'input_method'>
export type BehaviorParticipation = Pick<Tables['study_participations']['Row'], 'profile_id' | 'started_at' | 'ended_at'>


export type TimingSummary = {
  events: number
  withTiming: number
  usable: number
  excluded: number
  coveragePercent: number | null
  medianMs: number | null
  p90Ms: number | null
  p95Ms: number | null
}

export type ParticipantBehavior = {
  availableCaptions: number
  participation: {
    available: boolean
    started: number
    finished: number
    finishRate: number | null
    medianDurationMs: number | null
    ratersWithoutParticipation: number
    startersWithoutRatings: number
  }
  raters: {
    count: number
    ratingsPerRater: { median: number | null; max: number | null }
    topTenPercentShare: number | null
    topTenPercentCount: number
    coverageBuckets: Array<{ label: string; participants: number; percent: number }>
    sessions: number | null
  }
  voteTiming: TimingSummary
  navigationTiming: TimingSummary
  inputMethods: Array<{ method: InputMethod; votes: number; percent: number }>
  revisions: { pairsWithMultipleEvents: number; changedCategory: number; ratedPairs: number }
  activity: Array<{ day: string; ratings: number; raters: number }>
  flagged: FlaggedParticipant[]
}

export function summarizeTiming(values: Array<number | null>): TimingSummary {
  const withTiming = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const usable = withTiming.filter(value => value > 0 && value <= MAX_PLAUSIBLE_MS).sort((a, b) => a - b)
  return {
    events: values.length,
    withTiming: withTiming.length,
    usable: usable.length,
    excluded: withTiming.length - usable.length,
    coveragePercent: values.length ? withTiming.length / values.length * 100 : null,
    medianMs: percentile(usable, 0.5),
    p90Ms: percentile(usable, 0.9),
    p95Ms: percentile(usable, 0.95),
  }
}

function dayKey(iso: string, timeZone: string): string | null {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  // en-CA formats as YYYY-MM-DD, which sorts chronologically.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

const COVERAGE_BUCKETS = [
  { label: 'Under 25%', max: 25 },
  { label: '25–49%', max: 50 },
  { label: '50–74%', max: 75 },
  { label: '75–99%', max: 100 },
  { label: 'All captions', max: Infinity },
]

export function buildParticipantBehavior(input: {
  mappings: BehaviorMapping[]
  votes: BehaviorVote[]
  navigation: BehaviorNavigation[]
  participations: BehaviorParticipation[] | null
  timeZone: string
}): ParticipantBehavior {
  // Like the Results tab, only count events whose mapping belongs to this
  // study and points at the same caption the event recorded.
  const mappingCaption = new Map(input.mappings.map(mapping => [mapping.id, mapping.caption_id]))
  const inStudy = <T extends { study_caption_mapping_id: number | null; caption_id: string }>(event: T) =>
    event.study_caption_mapping_id !== null && mappingCaption.get(event.study_caption_mapping_id) === event.caption_id
  const votes = input.votes.filter(inStudy)
  const navigation = input.navigation.filter(inStudy)
  const availableCaptions = new Set(input.mappings.map(mapping => mapping.caption_id)).size

  // Ratings per participant and caption, oldest first, to find revisions.
  const pairs = new Map<string, BehaviorVote[]>()
  for (const vote of votes) {
    const key = `${vote.profile_id}\u0000${vote.caption_id}`
    const list = pairs.get(key) ?? []
    list.push(vote)
    pairs.set(key, list)
  }
  let pairsWithMultipleEvents = 0
  let changedCategory = 0
  const captionsByRater = new Map<string, Set<string>>()
  for (const list of pairs.values()) {
    const first = list[0]
    const rated = captionsByRater.get(first.profile_id) ?? new Set<string>()
    rated.add(first.caption_id)
    captionsByRater.set(first.profile_id, rated)
    if (list.length < 2) continue
    pairsWithMultipleEvents++
    list.sort((a, b) => Date.parse(a.created_datetime_utc) - Date.parse(b.created_datetime_utc) || a.id - b.id)
    if (studyRatingCategory(list[0].vote_value) !== studyRatingCategory(list.at(-1)!.vote_value)) changedCategory++
  }

  // Contribution counts use distinct captions rated, so a participant who
  // revises a rating is not counted twice.
  const contributions = [...captionsByRater.values()].map(set => set.size).sort((a, b) => b - a)
  const totalContributions = contributions.reduce((sum, count) => sum + count, 0)
  const topCount = contributions.length ? Math.max(1, Math.ceil(contributions.length * 0.1)) : 0
  const topShare = totalContributions
    ? contributions.slice(0, topCount).reduce((sum, count) => sum + count, 0) / totalContributions * 100
    : null
  const ascending = [...contributions].reverse()
  const bucketCounts = COVERAGE_BUCKETS.map(() => 0)
  if (availableCaptions > 0) {
    for (const count of contributions) {
      const percent = count / availableCaptions * 100
      const index = percent >= 100 ? COVERAGE_BUCKETS.length - 1 : COVERAGE_BUCKETS.findIndex(bucket => percent < bucket.max)
      bucketCounts[index]++
    }
  }

  const sessionIds = votes.map(vote => vote.session_id).filter((id): id is string => !!id)

  const methodCounts = new Map<InputMethod, number>()
  for (const vote of votes) methodCounts.set(vote.input_method, (methodCounts.get(vote.input_method) ?? 0) + 1)

  const days = new Map<string, { ratings: number; raters: Set<string> }>()
  for (const vote of votes) {
    const day = dayKey(vote.created_datetime_utc, input.timeZone)
    if (!day) continue
    const entry = days.get(day) ?? { ratings: 0, raters: new Set<string>() }
    entry.ratings++
    entry.raters.add(vote.profile_id)
    days.set(day, entry)
  }

  const participations = input.participations
  const starters = new Set((participations ?? []).map(row => row.profile_id))
  const finishedRows = (participations ?? []).filter(row => row.ended_at)
  const durations = finishedRows
    .map(row => Date.parse(row.ended_at!) - Date.parse(row.started_at))
    .filter(ms => Number.isFinite(ms) && ms >= 0)
    .sort((a, b) => a - b)
  const finishers = new Set(finishedRows.map(row => row.profile_id))

  return {
    availableCaptions,
    participation: {
      available: participations !== null,
      started: starters.size,
      finished: finishers.size,
      finishRate: starters.size ? finishers.size / starters.size * 100 : null,
      medianDurationMs: percentile(durations, 0.5),
      ratersWithoutParticipation: participations === null ? 0 : [...captionsByRater.keys()].filter(id => !starters.has(id)).length,
      startersWithoutRatings: [...starters].filter(id => !captionsByRater.has(id)).length,
    },
    raters: {
      count: contributions.length,
      ratingsPerRater: { median: percentile(ascending, 0.5), max: contributions[0] ?? null },
      topTenPercentShare: topShare,
      topTenPercentCount: topCount,
      coverageBuckets: COVERAGE_BUCKETS.map((bucket, index) => ({
        label: bucket.label,
        participants: bucketCounts[index],
        percent: contributions.length ? bucketCounts[index] / contributions.length * 100 : 0,
      })),
      sessions: sessionIds.length ? new Set(sessionIds).size : null,
    },
    voteTiming: summarizeTiming(votes.map(vote => vote.time_to_vote_ms)),
    navigationTiming: summarizeTiming(navigation.map(event => event.time_to_next_caption_ms)),
    inputMethods: INPUT_METHODS.map(method => ({
      method,
      votes: methodCounts.get(method) ?? 0,
      percent: votes.length ? (methodCounts.get(method) ?? 0) / votes.length * 100 : 0,
    })),
    revisions: { pairsWithMultipleEvents, changedCategory, ratedPairs: pairs.size },
    activity: [...days.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([day, entry]) => ({ day, ratings: entry.ratings, raters: entry.raters.size })),
    flagged: flagCarelessParticipants(input.mappings, input.votes, input.navigation)
      .map(person => ({ ...person, name: null, email: null })),
  }
}

// Matches the Results tab. A page shorter than this ends pagination, so it must
// not exceed the API's max-rows setting.
const PAGE_SIZE = 500

async function fetchAll<T>(load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  signal: AbortSignal, what: string): Promise<T[]> {
  const rows: T[] = []
  // Fetch every page; Supabase's row limit must not silently truncate results.
  for (let offset = 0; ; offset += PAGE_SIZE) {
    signal.throwIfAborted()
    const { data, error } = await load(offset, offset + PAGE_SIZE - 1)
    if (error) throw new Error(`Could not load ${what}: ${error.message}`)
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE_SIZE) return rows
  }
}

// Names and emails for flagged participants, read with the admin's own session.
// A failed lookup leaves the profile ID as the only identifier.
async function withProfiles(flagged: FlaggedParticipant[], signal: AbortSignal): Promise<FlaggedParticipant[]> {
  if (!flagged.length || !supabase) return flagged
  const client = supabase
  const profiles = new Map<string, { email: string | null; first_name: string | null; last_name: string | null }>()
  try {
    const ids = flagged.map(person => person.profileId)
    for (let start = 0; start < ids.length; start += 100) {
      const { data, error } = await client.from('profiles').select('id, email, first_name, last_name')
        .in('id', ids.slice(start, start + 100)).abortSignal(signal)
      if (error) throw error
      for (const row of data ?? []) profiles.set(row.id, row)
    }
  } catch {
    signal.throwIfAborted()
    return flagged
  }
  return flagged.map(person => {
    const profile = profiles.get(person.profileId)
    const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim()
    return { ...person, name: name || null, email: profile?.email ?? null }
  })
}

export const StudyParticipantBehaviorService = {
  async get(studyId: number, timeZone: string, signal: AbortSignal): Promise<ParticipantBehavior> {
    if (!Number.isSafeInteger(studyId) || studyId <= 0) throw new Error('Invalid study ID.')
    if (!supabase) throw new Error('Supabase is not configured.')
    const client = supabase
    const mappings = await fetchAll<BehaviorMapping>((from, to) => client.from('study_caption_mappings')
      .select('id, caption_id').eq('study_id', studyId).order('id').range(from, to).abortSignal(signal),
    signal, 'study captions')
    if (!mappings.length) {
      return buildParticipantBehavior({ mappings, votes: [], navigation: [], participations: [], timeZone })
    }
    const [votes, navigation] = await Promise.all([
      fetchAll<BehaviorVote>((from, to) => client.from('study_caption_vote_events')
        .select('id, caption_id, profile_id, study_caption_mapping_id, vote_value, created_datetime_utc, time_to_vote_ms, input_method, session_id, study_caption_mappings!inner(study_id)')
        .eq('study_caption_mappings.study_id', studyId).order('id').range(from, to).abortSignal(signal),
      signal, 'study ratings'),
      fetchAll<BehaviorNavigation>((from, to) => client.from('study_caption_navigation_events')
        .select('id, caption_id, profile_id, study_caption_mapping_id, time_to_next_caption_ms, input_method, study_caption_mappings!inner(study_id)')
        .eq('study_caption_mappings.study_id', studyId).order('id').range(from, to).abortSignal(signal),
      signal, 'navigation events'),
    ])
    let participations: BehaviorParticipation[] | null
    try {
      participations = await fetchAll<BehaviorParticipation>((from, to) => client.from('study_participations')
        .select('profile_id, started_at, ended_at').eq('study_id', studyId)
        .order('profile_id').order('started_at').range(from, to).abortSignal(signal),
      signal, 'participation records')
    } catch {
      signal.throwIfAborted()
      // Participation records are optional; a failed read is not an empty cohort.
      participations = null
    }
    signal.throwIfAborted()
    const behavior = buildParticipantBehavior({ mappings, votes, navigation, participations, timeZone })
    behavior.flagged = await withProfiles(behavior.flagged, signal)
    return behavior
  },
}
