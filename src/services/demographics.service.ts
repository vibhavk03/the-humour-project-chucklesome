import { supabase } from '@/utils/supabase/client'
import type { Database } from '@/types/supabase'
import {
  applyInsertAuditFields,
  applyUpdateAuditFields,
  getCurrentProfileId,
} from '@/utils/supabase/audit'

export type DemographicQuestion =
  Database['public']['Tables']['demographic_questions']['Row']
export type DemographicAnswer =
  Database['public']['Tables']['demographic_answers']['Row']
export type DemographicMapping =
  Database['public']['Tables']['demographic_answer_question_mapping']['Row']
export type DemographicResponse =
  Database['public']['Tables']['demographic_user_responses']['Row']
export type DemographicProfile = Pick<
  Database['public']['Tables']['profiles']['Row'],
  'id' | 'email' | 'first_name' | 'last_name'
>

export type DemographicOverviewFilters = {
  /** Limit results to users who took part in this study. */
  studyId: number | null
  /** Free text matched against question text, answer text, user name/email, or response Id. */
  search: string
  /** Free text matched against user first name, last name, email, or user Id. */
  user: string
  questionId: number | null
  answerId: number | null
  /** Inclusive start date, `YYYY-MM-DD` (UTC). */
  fromDate: string
  /** Inclusive end date, `YYYY-MM-DD` (UTC). */
  toDate: string
  /** When false, responses whose question–answer pairing was removed are hidden. */
  includeRemoved: boolean
}

export type DemographicOverviewRow = {
  id: number
  userId: string
  userLabel: string
  userEmail: string | null
  questionId: number
  question: string
  answerId: number
  answer: string
  mappingId: number
  mappingRemoved: boolean
  answeredAt: string
}

export type DemographicOverviewSort = {
  column: 'id' | 'user'
  direction: 'asc' | 'desc'
}

export const DEFAULT_OVERVIEW_SORT: DemographicOverviewSort = {
  column: 'id',
  direction: 'desc',
}

export type DemographicAnswerCount = {
  answerId: number
  answer: string
  displayOrder: number
  removed: boolean
  count: number
}

export type DemographicStudyParticipant = {
  userId: string
  name: string | null
  email: string | null
  /** Earliest participation start or study vote, if known. */
  joinedAt: string | null
}

// Caps on how many matching ids a text search expands into, so the generated
// `in.(...)` filters stay within request URL limits.
const MAX_MATCHED_PROFILES = 200
const MAX_MATCHED_MAPPINGS = 500

/**
 * Quote an ilike pattern for a PostgREST `or=(...)` filter, so commas and
 * parentheses in the search term cannot break the filter syntax.
 */
function ilikeValue(term: string) {
  return `"%${term.replace(/[\\"]/g, (char) => `\\${char}`)}%"`
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function profileDisplayName(profile: DemographicProfile | undefined) {
  if (!profile) return null
  return (
    [profile.first_name, profile.last_name].filter(Boolean).join(' ') ||
    profile.email ||
    null
  )
}

function nextDay(date: string) {
  const value = new Date(`${date}T00:00:00.000Z`)
  value.setUTCDate(value.getUTCDate() + 1)
  return value.toISOString()
}

async function auditUserId() {
  if (!supabase) throw new Error('Supabase is not configured.')
  return getCurrentProfileId(supabase)
}

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured.')
  return supabase
}

type DatabaseError = { code?: string; message?: string }

const isPrimaryKeyConflict = (error: DatabaseError | null) =>
  error?.code === '23505' &&
  (error.message?.toLowerCase().includes('pkey') ||
    error.message?.toLowerCase().includes('primary key'))

async function retryAllocatedInsert(
  insert: (firstId: number) => Promise<DatabaseError | null>,
  getNextId: () => Promise<number>
) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const error = await insert(await getNextId())
    if (!error) return
    if (!isPrimaryKeyConflict(error) || attempt === 4) throw error
  }
}

// User ids per `in.(...)` filter when querying by a study's participants; UUIDs
// are long, so larger batches risk exceeding request URL limits.
const USER_ID_BATCH = 150
// Supabase returns at most 1000 rows per request.
const FETCH_PAGE_SIZE = 1000
const PARTICIPANT_CACHE_MS = 60_000

const RESPONSE_SELECT = `id, user_id, created_datetime_utc, answer_question_mapping_id,
  mapping:demographic_answer_question_mapping!inner(
    id, question_id, answer_id, is_deleted,
    question:demographic_questions(question),
    answer:demographic_answers(answer)
  )`

function chunk<T>(items: T[], size: number) {
  const batches: T[][] = []
  for (let index = 0; index < items.length; index += size)
    batches.push(items.slice(index, index + size))
  return batches
}

/** Read every page of a query, so the 1000-row limit cannot truncate results. */
async function fetchAllPages<T>(
  load: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: DatabaseError | null }>
) {
  const rows: T[] = []
  for (let offset = 0; ; offset += FETCH_PAGE_SIZE) {
    const { data, error } = await load(offset, offset + FETCH_PAGE_SIZE - 1)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < FETCH_PAGE_SIZE) return rows
  }
}

type DateFilterable<Q> = {
  gte(column: 'created_datetime_utc', value: string): Q
  lt(column: 'created_datetime_utc', value: string): Q
}

function applyDateRange<Q extends DateFilterable<Q>>(
  query: Q,
  filters: Pick<DemographicOverviewFilters, 'fromDate' | 'toDate'>
): Q {
  let result = query
  if (filters.fromDate)
    result = result.gte(
      'created_datetime_utc',
      `${filters.fromDate}T00:00:00.000Z`
    )
  if (filters.toDate)
    result = result.lt('created_datetime_utc', nextDay(filters.toDate))
  return result
}

type StudyParticipantRecord = { userId: string; joinedAt: string | null }
const participantCache = new Map<
  number,
  { at: number; promise: Promise<StudyParticipantRecord[]> }
>()

function cachedParticipants(
  studyId: number,
  load: () => Promise<StudyParticipantRecord[]>
) {
  const hit = participantCache.get(studyId)
  if (hit && Date.now() - hit.at < PARTICIPANT_CACHE_MS) return hit.promise
  const promise = load()
  promise.catch(() => participantCache.delete(studyId))
  participantCache.set(studyId, { at: Date.now(), promise })
  return promise
}

function responseQueryProbe() {
  return requireClient()
    .from('demographic_user_responses')
    .select(RESPONSE_SELECT)
}
type ResponseQueryRow = NonNullable<
  Awaited<ReturnType<typeof responseQueryProbe>>['data']
>[number]

export class DemographicsService {
  static async listQuestions() {
    const { data, error } = await requireClient()
      .from('demographic_questions')
      .select('*')
      .order('id')
    if (error) throw error
    return data
  }

  static async createQuestion(question: string) {
    const client = requireClient()
    const profileId = await auditUserId()
    await retryAllocatedInsert(
      async (id) => {
        const { error } = await client
          .from('demographic_questions')
          .insert(applyInsertAuditFields({ id, question }, profileId))
        return error
      },
      () => this.nextQuestionId()
    )
  }

  static async createQuestions(questions: string[]) {
    const client = requireClient()
    const profileId = await auditUserId()
    await retryAllocatedInsert(
      async (firstId) => {
        const { error } = await client.from('demographic_questions').insert(
          applyInsertAuditFields(
            questions.map((question, index) => ({
              id: firstId + index,
              question,
            })),
            profileId
          )
        )
        return error
      },
      () => this.nextQuestionId()
    )
  }

  static async updateQuestion(id: number, question: string) {
    const client = requireClient()
    const profileId = await auditUserId()
    const { error } = await client
      .from('demographic_questions')
      .update(applyUpdateAuditFields({ question }, profileId))
      .eq('id', id)
    if (error) throw error
  }

  static async deleteQuestion(id: number) {
    const { error } = await requireClient()
      .from('demographic_questions')
      .delete()
      .eq('id', id)
    if (error) throw error
  }

  static async listAnswers() {
    const { data, error } = await requireClient()
      .from('demographic_answers')
      .select('*')
      .order('id')
    if (error) throw error
    return data
  }

  static async createAnswer(answer: string) {
    const client = requireClient()
    const profileId = await auditUserId()
    await retryAllocatedInsert(
      async (id) => {
        const { error } = await client
          .from('demographic_answers')
          .insert(applyInsertAuditFields({ id, answer }, profileId))
        return error
      },
      () => this.nextAnswerId()
    )
  }

  static async createAnswers(answers: string[]) {
    const client = requireClient()
    const profileId = await auditUserId()
    await retryAllocatedInsert(
      async (firstId) => {
        const { error } = await client.from('demographic_answers').insert(
          applyInsertAuditFields(
            answers.map((answer, index) => ({
              id: firstId + index,
              answer,
            })),
            profileId
          )
        )
        return error
      },
      () => this.nextAnswerId()
    )
  }

  static async updateAnswer(id: number, answer: string) {
    const client = requireClient()
    const profileId = await auditUserId()
    const { error } = await client
      .from('demographic_answers')
      .update(applyUpdateAuditFields({ answer }, profileId))
      .eq('id', id)
    if (error) throw error
  }

  static async deleteAnswer(id: number) {
    const { error } = await requireClient()
      .from('demographic_answers')
      .delete()
      .eq('id', id)
    if (error) throw error
  }

  static async listMappings() {
    const { data, error } = await requireClient()
      .from('demographic_answer_question_mapping')
      .select('*')
      .order('id')
    if (error) throw error
    return data
  }

  static async createMapping(
    values: Pick<
      DemographicMapping,
      'question_id' | 'answer_id' | 'display_order' | 'is_deleted'
    >
  ) {
    const client = requireClient()
    const profileId = await auditUserId()
    await retryAllocatedInsert(
      async (id) => {
        const { error } = await client
          .from('demographic_answer_question_mapping')
          .insert(applyInsertAuditFields({ ...values, id }, profileId))
        return error
      },
      () => this.nextMappingId()
    )
  }

  static async createMappings(
    values: Pick<
      DemographicMapping,
      'question_id' | 'answer_id' | 'display_order' | 'is_deleted'
    >[]
  ) {
    const client = requireClient()
    const profileId = await auditUserId()
    await retryAllocatedInsert(
      async (firstId) => {
        const { error } = await client
          .from('demographic_answer_question_mapping')
          .insert(
            applyInsertAuditFields(
              values.map((value, index) => ({
                ...value,
                id: firstId + index,
              })),
              profileId
            )
          )
        return error
      },
      () => this.nextMappingId()
    )
  }

  static async updateMapping(
    id: number,
    values: Pick<
      DemographicMapping,
      'question_id' | 'answer_id' | 'display_order' | 'is_deleted'
    >
  ) {
    const client = requireClient()
    const profileId = await auditUserId()
    const { error } = await client
      .from('demographic_answer_question_mapping')
      .update(applyUpdateAuditFields(values, profileId))
      .eq('id', id)
    if (error) throw error
  }

  static async updateMappings(
    values: Pick<
      DemographicMapping,
      'id' | 'question_id' | 'answer_id' | 'display_order' | 'is_deleted'
    >[]
  ) {
    if (!values.length) return
    const client = requireClient()
    const profileId = await auditUserId()
    const { error } = await client
      .from('demographic_answer_question_mapping')
      .upsert(
        values.map((value) => applyUpdateAuditFields(value, profileId)),
        { onConflict: 'id' }
      )
    if (error) throw error
  }

  static async deleteMapping(id: number) {
    const { error } = await requireClient()
      .from('demographic_answer_question_mapping')
      .delete()
      .eq('id', id)
    if (error) throw error
  }

  static async listResponses() {
    const { data, error } = await requireClient()
      .from('demographic_user_responses')
      .select('*')
      .order('id')
    if (error) throw error
    return data
  }

  static async createResponse(
    values: Pick<DemographicResponse, 'user_id' | 'answer_question_mapping_id'>
  ) {
    const client = requireClient()
    await retryAllocatedInsert(
      async (id) => {
        const { error } = await client
          .from('demographic_user_responses')
          .insert({ ...values, id })
        return error
      },
      () => this.nextResponseId()
    )
  }

  static async createResponses(
    values: Pick<
      DemographicResponse,
      'user_id' | 'answer_question_mapping_id'
    >[]
  ) {
    const client = requireClient()
    await retryAllocatedInsert(
      async (firstId) => {
        const { error } = await client
          .from('demographic_user_responses')
          .insert(
            values.map((value, index) => ({ ...value, id: firstId + index }))
          )
        return error
      },
      () => this.nextResponseId()
    )
  }

  private static async nextQuestionId() {
    const { data, error } = await requireClient()
      .from('demographic_questions')
      .select('id')
      .order('id', { ascending: false })
      .limit(1)
    if (error) throw error
    return (data[0]?.id ?? -1) + 1
  }

  private static async nextAnswerId() {
    const { data, error } = await requireClient()
      .from('demographic_answers')
      .select('id')
      .order('id', { ascending: false })
      .limit(1)
    if (error) throw error
    return (data[0]?.id ?? -1) + 1
  }

  private static async nextMappingId() {
    const { data, error } = await requireClient()
      .from('demographic_answer_question_mapping')
      .select('id')
      .order('id', { ascending: false })
      .limit(1)
    if (error) throw error
    return (data[0]?.id ?? -1) + 1
  }

  private static async nextResponseId() {
    const { data, error } = await requireClient()
      .from('demographic_user_responses')
      .select('id')
      .order('id', { ascending: false })
      .limit(1)
    if (error) throw error
    return (data[0]?.id ?? -1) + 1
  }

  static async deleteMany(
    kind: 'questions' | 'answers' | 'mappings' | 'responses',
    ids: number[]
  ) {
    if (!ids.length) return
    const client = requireClient()
    const query =
      kind === 'questions'
        ? client.from('demographic_questions').delete().in('id', ids)
        : kind === 'answers'
          ? client.from('demographic_answers').delete().in('id', ids)
          : kind === 'mappings'
            ? client
                .from('demographic_answer_question_mapping')
                .delete()
                .in('id', ids)
            : client.from('demographic_user_responses').delete().in('id', ids)
    const { error } = await query
    if (error) throw error
  }

  static async setMappingsDeleted(ids: number[], isDeleted: boolean) {
    if (!ids.length) return
    const client = requireClient()
    const profileId = await auditUserId()
    const { error } = await client
      .from('demographic_answer_question_mapping')
      .update(applyUpdateAuditFields({ is_deleted: isDeleted }, profileId))
      .in('id', ids)
    if (error) throw error
  }

  static async updateResponse(
    id: number,
    values: Pick<DemographicResponse, 'user_id' | 'answer_question_mapping_id'>
  ) {
    const { error } = await requireClient()
      .from('demographic_user_responses')
      .update({ ...values, modified_datetime_utc: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  }

  static async deleteResponse(id: number) {
    const { error } = await requireClient()
      .from('demographic_user_responses')
      .delete()
      .eq('id', id)
    if (error) throw error
  }

  /**
   * Profile ids matching the term (capped). A user Id matches exactly;
   * otherwise every word must appear in the first name, last name, or email,
   * so full names like "Nola Ashworth" match across both name columns.
   */
  private static async matchProfileIds(term: string) {
    let query = requireClient().from('profiles').select('id')
    if (UUID_PATTERN.test(term)) {
      query = query.eq('id', term)
    } else {
      // Each .or() call is ANDed with the others.
      term
        .split(/\s+/)
        .filter(Boolean)
        .forEach((word) => {
          const pattern = ilikeValue(word)
          query = query.or(
            `first_name.ilike.${pattern},last_name.ilike.${pattern},email.ilike.${pattern}`
          )
        })
    }
    const { data, error } = await query.limit(MAX_MATCHED_PROFILES)
    if (error) throw error
    return data.map((row) => row.id)
  }

  /** Mapping ids whose question text or answer text matches the term (capped). */
  private static async matchMappingIds(term: string) {
    const client = requireClient()
    const pattern = `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`
    const [questionResult, answerResult] = await Promise.all([
      client
        .from('demographic_questions')
        .select('id')
        .ilike('question', pattern),
      client.from('demographic_answers').select('id').ilike('answer', pattern),
    ])
    if (questionResult.error) throw questionResult.error
    if (answerResult.error) throw answerResult.error
    const questionIds = questionResult.data.map((row) => row.id)
    const answerIds = answerResult.data.map((row) => row.id)
    if (!questionIds.length && !answerIds.length) return []

    const filters = []
    if (questionIds.length)
      filters.push(`question_id.in.(${questionIds.join(',')})`)
    if (answerIds.length) filters.push(`answer_id.in.(${answerIds.join(',')})`)
    const { data, error } = await client
      .from('demographic_answer_question_mapping')
      .select('id')
      .or(filters.join(','))
      .limit(MAX_MATCHED_MAPPINGS)
    if (error) throw error
    return data.map((row) => row.id)
  }

  /**
   * One page of user responses joined to their question, answer and user.
   * Without a study and sorted by Id, filtering and paging run in the
   * database. With a study, its participant list can be too long for one
   * request, so responses are fetched in batches of participants and paged
   * here. Responses have no database link to profiles, so sorting by user
   * name also fetches every match and sorts and pages here.
   */
  static async searchResponses(
    filters: DemographicOverviewFilters,
    page: number,
    pageSize: number,
    sort: DemographicOverviewSort = DEFAULT_OVERVIEW_SORT
  ): Promise<{ rows: DemographicOverviewRow[]; total: number }> {
    const ascending = sort.direction === 'asc'
    const empty = { rows: [], total: 0 }
    const search = filters.search.trim()
    const userTerm = filters.user.trim()

    const [userIds, searchProfileIds, searchMappingIds, participantIds] =
      await Promise.all([
        userTerm ? this.matchProfileIds(userTerm) : Promise.resolve(null),
        search ? this.matchProfileIds(search) : Promise.resolve([]),
        search ? this.matchMappingIds(search) : Promise.resolve([]),
        filters.studyId !== null
          ? this.studyParticipantIds(filters.studyId)
          : Promise.resolve(null),
      ])
    const searchResponseId = /^\d+$/.test(search) ? Number(search) : null

    if (userIds && userIds.length === 0) return empty
    if (
      search &&
      !searchProfileIds.length &&
      !searchMappingIds.length &&
      searchResponseId === null
    ) {
      return empty
    }

    const buildQuery = (withCount: boolean) => {
      let query = requireClient()
        .from('demographic_user_responses')
        .select(RESPONSE_SELECT, withCount ? { count: 'exact' } : {})
      if (!filters.includeRemoved) query = query.eq('mapping.is_deleted', false)
      if (filters.questionId !== null)
        query = query.eq('mapping.question_id', filters.questionId)
      if (filters.answerId !== null)
        query = query.eq('mapping.answer_id', filters.answerId)
      query = applyDateRange(query, filters)
      if (search) {
        const or: string[] = []
        if (searchMappingIds.length)
          or.push(
            `answer_question_mapping_id.in.(${searchMappingIds.join(',')})`
          )
        if (searchProfileIds.length)
          or.push(`user_id.in.(${searchProfileIds.join(',')})`)
        if (searchResponseId !== null) or.push(`id.eq.${searchResponseId}`)
        query = query.or(or.join(','))
      }
      return query
    }

    const from = Math.max(0, page - 1) * pageSize
    let pageRows: ResponseQueryRow[]
    let total: number
    let profiles: Map<string, DemographicProfile> | null = null
    if (participantIds === null && sort.column === 'id') {
      let query = buildQuery(true)
      if (userIds) query = query.in('user_id', userIds)
      const { data, error, count } = await query
        .order('id', { ascending })
        .range(from, from + pageSize - 1)
      if (error) throw error
      pageRows = data
      total = count ?? 0
    } else {
      let all: ResponseQueryRow[]
      if (participantIds === null) {
        all = await fetchAllPages((rangeFrom, rangeTo) => {
          let query = buildQuery(false)
          if (userIds) query = query.in('user_id', userIds)
          return query
            .order('id', { ascending: false })
            .range(rangeFrom, rangeTo)
        })
      } else {
        const participantSet = new Set(participantIds)
        const scopedUserIds = userIds
          ? userIds.filter((id) => participantSet.has(id))
          : participantIds
        if (!scopedUserIds.length) return empty
        all = (
          await Promise.all(
            chunk(scopedUserIds, USER_ID_BATCH).map((batch) =>
              fetchAllPages((rangeFrom, rangeTo) =>
                buildQuery(false)
                  .in('user_id', batch)
                  .order('id', { ascending: false })
                  .range(rangeFrom, rangeTo)
              )
            )
          )
        ).flat()
      }

      const sign = ascending ? 1 : -1
      if (sort.column === 'user') {
        profiles = await this.profilesById(all.map((row) => row.user_id))
        const names = new Map(
          [...new Set(all.map((row) => row.user_id))].map((userId) => [
            userId,
            profileDisplayName(profiles?.get(userId)) ?? userId,
          ])
        )
        all.sort(
          (left, right) =>
            sign *
              (names.get(left.user_id) ?? '').localeCompare(
                names.get(right.user_id) ?? '',
                undefined,
                { sensitivity: 'base', numeric: true }
              ) ||
            // Keep one user's responses together, newest first.
            right.id - left.id
        )
      } else {
        all.sort((left, right) => sign * (left.id - right.id))
      }
      pageRows = all.slice(from, from + pageSize)
      total = all.length
    }

    profiles ??= await this.profilesById(pageRows.map((row) => row.user_id))
    const profileMap = profiles
    return {
      total,
      rows: pageRows.map((row) => {
        const profile = profileMap.get(row.user_id)
        return {
          id: row.id,
          userId: row.user_id,
          userLabel: profileDisplayName(profile) ?? row.user_id,
          userEmail: profile?.email ?? null,
          questionId: row.mapping.question_id,
          question:
            row.mapping.question?.question ??
            `Question ${row.mapping.question_id}`,
          answerId: row.mapping.answer_id,
          answer:
            row.mapping.answer?.answer ?? `Answer ${row.mapping.answer_id}`,
          mappingId: row.mapping.id,
          mappingRemoved: row.mapping.is_deleted,
          answeredAt: row.created_datetime_utc,
        }
      }),
    }
  }

  /**
   * How many responses each answer of a question received. Every answer mapped
   * to the question is listed, including ones with no responses. Only the
   * study, date range and removed-pairings setting are applied.
   */
  static async questionAnswerCounts(
    questionId: number,
    filters: Pick<
      DemographicOverviewFilters,
      'studyId' | 'fromDate' | 'toDate' | 'includeRemoved'
    >
  ): Promise<DemographicAnswerCount[]> {
    const client = requireClient()
    let mappingQuery = client
      .from('demographic_answer_question_mapping')
      .select(
        'id, answer_id, display_order, is_deleted, answer:demographic_answers(answer)'
      )
      .eq('question_id', questionId)
      .order('display_order')
      .order('id')
    if (!filters.includeRemoved)
      mappingQuery = mappingQuery.eq('is_deleted', false)
    const { data: mappingRows, error } = await mappingQuery
    if (error) throw error

    let counts: number[]
    if (filters.studyId !== null) {
      const participantIds = await this.studyParticipantIds(filters.studyId)
      const mappingIds = mappingRows.map((mapping) => mapping.id)
      const byMapping = new Map<number, number>()
      if (participantIds.length && mappingIds.length) {
        const responses = (
          await Promise.all(
            chunk(participantIds, USER_ID_BATCH).map((batch) =>
              fetchAllPages((from, to) =>
                applyDateRange(
                  client
                    .from('demographic_user_responses')
                    .select('id, answer_question_mapping_id')
                    .in('answer_question_mapping_id', mappingIds)
                    .in('user_id', batch),
                  filters
                )
                  .order('id')
                  .range(from, to)
              )
            )
          )
        ).flat()
        responses.forEach((response) =>
          byMapping.set(
            response.answer_question_mapping_id,
            (byMapping.get(response.answer_question_mapping_id) ?? 0) + 1
          )
        )
      }
      counts = mappingRows.map((mapping) => byMapping.get(mapping.id) ?? 0)
    } else {
      counts = await Promise.all(
        mappingRows.map(async (mapping) => {
          const { count, error: countError } = await applyDateRange(
            client
              .from('demographic_user_responses')
              .select('id', { count: 'exact', head: true })
              .eq('answer_question_mapping_id', mapping.id),
            filters
          )
          if (countError) throw countError
          return count ?? 0
        })
      )
    }

    // A question can hold several pairings for the same answer (e.g. a removed
    // one and an active one); merge them into one entry per answer.
    const byAnswer = new Map<number, DemographicAnswerCount>()
    mappingRows.forEach((mapping, index) => {
      const existing = byAnswer.get(mapping.answer_id)
      if (existing) {
        existing.count += counts[index]
        existing.removed = existing.removed && mapping.is_deleted
        return
      }
      byAnswer.set(mapping.answer_id, {
        answerId: mapping.answer_id,
        answer: mapping.answer?.answer ?? `Answer ${mapping.answer_id}`,
        displayOrder: mapping.display_order,
        removed: mapping.is_deleted,
        count: counts[index],
      })
    })
    return [...byAnswer.values()]
  }

  static async listStudies() {
    const { data, error } = await requireClient()
      .from('studies')
      .select('id, slug, description')
      .order('id', { ascending: false })
    if (error) throw error
    return data
  }

  /**
   * Everyone who took part in a study: users with a participation record plus
   * users who voted in it (older studies may lack participation records).
   * Cached briefly so paging and filter changes do not refetch it.
   */
  static studyParticipantIds(studyId: number): Promise<string[]> {
    return cachedParticipants(studyId, () =>
      this.loadStudyParticipants(studyId)
    ).then((participants) => participants.map((item) => item.userId))
  }

  private static async loadStudyParticipants(
    studyId: number
  ): Promise<StudyParticipantRecord[]> {
    const client = requireClient()
    const [participations, votes] = await Promise.all([
      fetchAllPages((from, to) =>
        client
          .from('study_participations')
          .select('profile_id, started_at')
          .eq('study_id', studyId)
          .order('profile_id')
          .order('started_at')
          .range(from, to)
      ).catch(() => [] as { profile_id: string; started_at: string }[]),
      fetchAllPages((from, to) =>
        client
          .from('study_caption_vote_events')
          .select(
            'id, profile_id, created_datetime_utc, study_caption_mappings!inner(study_id)'
          )
          .eq('study_caption_mappings.study_id', studyId)
          .order('id')
          .range(from, to)
      ),
    ])
    const joinedAt = new Map<string, string | null>()
    const remember = (userId: string, at: string | null) => {
      const current = joinedAt.get(userId)
      if (current === undefined || (at && (!current || at < current)))
        joinedAt.set(userId, at)
    }
    participations.forEach((row) => remember(row.profile_id, row.started_at))
    votes.forEach((row) => remember(row.profile_id, row.created_datetime_utc))
    return [...joinedAt].map(([userId, at]) => ({ userId, joinedAt: at }))
  }

  /**
   * Participant counts for a study and the participants who have not answered
   * any demographic question.
   */
  static async studyParticipantSummary(studyId: number): Promise<{
    participantCount: number
    withDemographicsCount: number
    withoutDemographics: DemographicStudyParticipant[]
  }> {
    const participants = await cachedParticipants(studyId, () =>
      this.loadStudyParticipants(studyId)
    )
    const client = requireClient()
    const responded = new Set<string>()
    const responses = (
      await Promise.all(
        chunk(
          participants.map((item) => item.userId),
          USER_ID_BATCH
        ).map((batch) =>
          fetchAllPages((from, to) =>
            client
              .from('demographic_user_responses')
              .select('id, user_id')
              .in('user_id', batch)
              .order('id')
              .range(from, to)
          )
        )
      )
    ).flat()
    responses.forEach((response) => responded.add(response.user_id))

    const missing = participants.filter((item) => !responded.has(item.userId))
    const profiles = await this.profilesById(missing.map((item) => item.userId))
    return {
      participantCount: participants.length,
      withDemographicsCount: participants.length - missing.length,
      withoutDemographics: missing
        .map((item) => {
          const profile = profiles.get(item.userId)
          return {
            userId: item.userId,
            name:
              [profile?.first_name, profile?.last_name]
                .filter(Boolean)
                .join(' ') || null,
            email: profile?.email ?? null,
            joinedAt: item.joinedAt,
          }
        })
        .sort((left, right) =>
          (left.name ?? left.email ?? left.userId).localeCompare(
            right.name ?? right.email ?? right.userId
          )
        ),
    }
  }

  private static async profilesById(ids: string[]) {
    const profiles = new Map<string, DemographicProfile>()
    const unique = [...new Set(ids)]
    const batches = await Promise.all(
      chunk(unique, USER_ID_BATCH).map(async (batch) => {
        const { data, error } = await requireClient()
          .from('profiles')
          .select('id, email, first_name, last_name')
          .in('id', batch)
        if (error) throw error
        return data
      })
    )
    batches.flat().forEach((profile) => profiles.set(profile.id, profile))
    return profiles
  }

  static async listProfiles() {
    const { data, error } = await requireClient()
      .from('profiles')
      .select('id, email, first_name, last_name')
      .order('email')
    if (error) throw error
    return data
  }
}
