import { describe, expect, it, vi } from 'vitest'

vi.mock('@/utils/supabase/client', () => ({ supabase: null }))
import { flagCarelessParticipants } from './study-careless'

const mappings = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, caption_id: `c${i + 1}` }))
let nextId = 1
const vote = (profile: string, n: number, value = 'funny', ms: number | null = 4000) => ({
  id: nextId++, profile_id: profile, caption_id: `c${n}`, study_caption_mapping_id: n, vote_value: value,
  created_datetime_utc: `2026-11-10T12:00:${String(nextId % 60).padStart(2, '0')}Z`, time_to_vote_ms: ms,
})
const nav = (profile: string, n: number, ms: number | null) => ({
  profile_id: profile, caption_id: `c${n}`, study_caption_mapping_id: n, time_to_next_caption_ms: ms,
})
const captions = (count: number) => Array.from({ length: count }, (_, i) => i + 1)

describe('flagCarelessParticipants', () => {
  it('flags someone who liked almost every caption they saw', () => {
    const [person] = flagCarelessParticipants(mappings, captions(6).map(n => vote('liker', n)), captions(6).map(n => nav('liker', n, 4000)))
    expect(person).toMatchObject({ profileId: 'liker', seen: 6, funnyPercent: 100, reasons: ['likedAll'] })
  })

  it('flags someone who skipped through captions too fast to read them', () => {
    const [person] = flagCarelessParticipants(mappings, [vote('fast', 1)], captions(8).map(n => nav('fast', n, 600)))
    expect(person).toMatchObject({ profileId: 'fast', seen: 8, medianMsPerCaption: 600, reasons: ['tooFast'] })
  })

  it('falls back to time-to-vote when a caption has no navigation timing', () => {
    const [person] = flagCarelessParticipants(mappings, captions(5).map(n => vote('both', n, 'funny', 500)), [])
    expect(person.reasons).toEqual(['likedAll', 'tooFast'])
  })

  it('does not judge participants who saw fewer than 5 captions, or who behaved normally', () => {
    const votes = [...captions(4).map(n => vote('few', n, 'funny', 300)), ...captions(3).map(n => vote('normal', n))]
    const navigation = captions(8).map(n => nav('normal', n, 5000))
    expect(flagCarelessParticipants(mappings, votes, navigation)).toEqual([])
  })

  it('ignores implausible timings and events from other studies', () => {
    const zeroes = captions(6).map(n => nav('idle', n, 0))
    expect(flagCarelessParticipants(mappings, [], zeroes)).toEqual([])
    const otherStudy = captions(6).map(n => ({ ...vote('outsider', n), study_caption_mapping_id: 99 }))
    expect(flagCarelessParticipants(mappings, otherStudy, [])).toEqual([])
  })
})
