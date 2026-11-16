import { describe, expect, it, vi } from 'vitest'

vi.mock('@/utils/supabase/client', () => ({ supabase: null }))
import {
  buildParticipantBehavior,
  percentile,
  summarizeTiming,
  type BehaviorNavigation,
  type BehaviorVote,
} from './study-participant-behavior.service'

let nextId = 1
const vote = (profile: string, caption: string, mapping: number | null, value: BehaviorVote['vote_value'],
  at: string, extra: Partial<BehaviorVote> = {}): BehaviorVote => ({
  id: nextId++, profile_id: profile, caption_id: caption, study_caption_mapping_id: mapping, vote_value: value,
  created_datetime_utc: at, time_to_vote_ms: 1000, input_method: 'button', session_id: `s-${profile}`, ...extra,
})
const nav = (caption: string, mapping: number, ms: number): BehaviorNavigation => ({
  id: nextId++, profile_id: 'p', caption_id: caption, study_caption_mapping_id: mapping,
  time_to_next_caption_ms: ms, input_method: 'swipe',
})

const mappings = [
  { id: 1, caption_id: 'a' },
  { id: 2, caption_id: 'b' },
  { id: 3, caption_id: 'c' },
  { id: 4, caption_id: 'd' },
]

describe('percentile and timing', () => {
  it('interpolates between ranks', () => {
    expect(percentile([], 0.5)).toBeNull()
    expect(percentile([10], 0.95)).toBe(10)
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5)
  })

  it('reports coverage and excludes implausible intervals without treating null as zero', () => {
    const summary = summarizeTiming([null, 0, 500, 1500, 20 * 60 * 1000])
    expect(summary).toMatchObject({ events: 5, withTiming: 4, usable: 2, excluded: 2, coveragePercent: 80, medianMs: 1000 })
  })
})

describe('buildParticipantBehavior', () => {
  const votes = [
    vote('p1', 'a', 1, 'funny', '2026-11-01T23:30:00Z'),
    vote('p1', 'a', 1, 'not funny at all', '2026-11-02T01:00:00Z', { input_method: 'keyboard' }),
    vote('p1', 'b', 2, 'funny', '2026-11-02T01:00:00Z'),
    vote('p1', 'c', 3, 'very funny', '2026-11-02T01:00:00Z'),
    vote('p1', 'd', 4, 'funny', '2026-11-02T01:00:00Z'),
    vote('p2', 'a', 1, 'meh', '2026-11-02T02:00:00Z', { time_to_vote_ms: null, input_method: 'swipe' }),
    // Mapping belongs to another caption, and a missing mapping: both excluded.
    vote('p3', 'a', 2, 'funny', '2026-11-02T02:00:00Z'),
    vote('p3', 'a', null, 'funny', '2026-11-02T02:00:00Z'),
  ]
  const participations = [
    { profile_id: 'p1', started_at: '2026-11-02T00:00:00Z', ended_at: '2026-11-02T00:10:00Z' },
    { profile_id: 'p4', started_at: '2026-11-02T00:00:00Z', ended_at: null },
  ]
  const result = buildParticipantBehavior({
    mappings, votes, navigation: [nav('a', 1, 2000), nav('a', 2, 9000)], participations, timeZone: 'UTC',
  })

  it('scopes events to this study and counts revisions', () => {
    expect(result.availableCaptions).toBe(4)
    expect(result.raters.count).toBe(2)
    expect(result.revisions).toEqual({ pairsWithMultipleEvents: 1, changedCategory: 1, ratedPairs: 5 })
    expect(result.navigationTiming.events).toBe(1)
  })

  it('summarizes participation and contribution', () => {
    expect(result.participation).toMatchObject({
      available: true, started: 2, finished: 1, finishRate: 50, medianDurationMs: 600_000,
      ratersWithoutParticipation: 1, startersWithoutRatings: 1,
    })
    expect(result.raters.ratingsPerRater).toEqual({ median: 2.5, max: 4 })
    expect(result.raters.topTenPercentCount).toBe(1)
    expect(result.raters.topTenPercentShare).toBe(80)
    const buckets = Object.fromEntries(result.raters.coverageBuckets.map(b => [b.label, b.participants]))
    expect(buckets['All captions']).toBe(1)
    expect(buckets['25–49%']).toBe(1)
    expect(result.raters.sessions).toBe(2)
  })

  it('counts input methods across all events and groups activity by time zone day', () => {
    expect(result.inputMethods.find(m => m.method === 'button')?.votes).toBe(4)
    expect(result.inputMethods.find(m => m.method === 'keyboard')?.votes).toBe(1)
    expect(result.activity).toEqual([
      { day: '2026-11-01', ratings: 1, raters: 1 },
      { day: '2026-11-02', ratings: 5, raters: 2 },
    ])
    const newYork = buildParticipantBehavior({ mappings, votes, navigation: [], participations, timeZone: 'America/New_York' })
    expect(newYork.activity.map(day => day.day)).toEqual(['2026-11-01'])
  })

  it('keeps unavailable participation distinct from an empty cohort', () => {
    const missing = buildParticipantBehavior({ mappings, votes, navigation: [], participations: null, timeZone: 'UTC' })
    expect(missing.participation).toMatchObject({ available: false, started: 0, finishRate: null, ratersWithoutParticipation: 0 })
  })

  it('handles a study without ratings', () => {
    const empty = buildParticipantBehavior({ mappings, votes: [], navigation: [], participations: [], timeZone: 'UTC' })
    expect(empty.raters).toMatchObject({ count: 0, topTenPercentShare: null, sessions: null })
    expect(empty.activity).toEqual([])
    expect(empty.voteTiming.coveragePercent).toBeNull()
  })
})
