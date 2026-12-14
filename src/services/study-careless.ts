import { studyRatingCategory } from '@/services/study-results.service'
import { isPlausibleMs, percentile } from '@/utils/study-timing'

// Tunable thresholds for spotting participants who likely weren't paying attention.
export const CARELESS_MIN_SEEN = 5
export const CARELESS_LIKED_PERCENT = 95
export const CARELESS_FAST_MS = 1500

export type CarelessReason = 'likedAll' | 'tooFast'
export type CarelessParticipant = {
  profileId: string
  seen: number
  funnyPercent: number
  medianMsPerCaption: number | null
  reasons: CarelessReason[]
}

type Mapping = { id: number; caption_id: string }
type InStudyEvent = { caption_id: string; profile_id: string; study_caption_mapping_id: number | null }
type Vote = InStudyEvent & { id: number; vote_value: string; created_datetime_utc: string; time_to_vote_ms?: number | null }
type Navigation = InStudyEvent & { time_to_next_caption_ms?: number | null }

/**
 * Participants who saw enough captions to judge and either liked almost all of
 * them or spent too little time per caption to have read them.
 */
export function flagCarelessParticipants(mappings: Mapping[], votes: Vote[], navigation: Navigation[]): CarelessParticipant[] {
  const mappingCaption = new Map(mappings.map(mapping => [mapping.id, mapping.caption_id]))
  const inStudy = (event: InStudyEvent) =>
    event.study_caption_mapping_id !== null && mappingCaption.get(event.study_caption_mapping_id) === event.caption_id

  type Caption = { latest?: Vote; navMs?: number; voteMs?: number }
  const people = new Map<string, Map<string, Caption>>()
  const entry = (event: InStudyEvent) => {
    const captions = people.get(event.profile_id) ?? new Map<string, Caption>()
    people.set(event.profile_id, captions)
    const caption = captions.get(event.caption_id) ?? {}
    captions.set(event.caption_id, caption)
    return caption
  }
  for (const event of navigation) {
    if (!inStudy(event)) continue
    const caption = entry(event)
    if (caption.navMs === undefined && isPlausibleMs(event.time_to_next_caption_ms)) caption.navMs = event.time_to_next_caption_ms
  }
  for (const vote of votes) {
    if (!inStudy(vote)) continue
    const caption = entry(vote)
    const previous = caption.latest
    if (!previous || Date.parse(vote.created_datetime_utc) - Date.parse(previous.created_datetime_utc) > 0 ||
      (vote.created_datetime_utc === previous.created_datetime_utc && vote.id > previous.id)) caption.latest = vote
    if (caption.voteMs === undefined && isPlausibleMs(vote.time_to_vote_ms)) caption.voteMs = vote.time_to_vote_ms
  }

  const flagged: CarelessParticipant[] = []
  for (const [profileId, captions] of people) {
    const seen = captions.size
    if (seen < CARELESS_MIN_SEEN) continue
    const list = [...captions.values()]
    const funny = list.filter(caption => caption.latest && studyRatingCategory(caption.latest.vote_value) === 'funny').length
    const funnyPercent = funny / seen * 100
    const times = list.map(caption => caption.navMs ?? caption.voteMs).filter((ms): ms is number => ms !== undefined)
      .sort((a, b) => a - b)
    const medianMsPerCaption = percentile(times, 0.5)
    const reasons: CarelessReason[] = []
    if (funnyPercent >= CARELESS_LIKED_PERCENT) reasons.push('likedAll')
    if (medianMsPerCaption !== null && medianMsPerCaption < CARELESS_FAST_MS) reasons.push('tooFast')
    if (reasons.length) flagged.push({ profileId, seen, funnyPercent, medianMsPerCaption, reasons })
  }
  return flagged.sort((a, b) => b.reasons.length - a.reasons.length ||
    (a.medianMsPerCaption ?? Infinity) - (b.medianMsPerCaption ?? Infinity) || a.profileId.localeCompare(b.profileId))
}
