'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Filter,
  RotateCcw,
  Search,
  Users,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import {
  DEFAULT_OVERVIEW_SORT,
  DemographicsService,
  type DemographicAnswerCount,
  type DemographicOverviewFilters,
  type DemographicOverviewRow,
  type DemographicQuestion,
  type DemographicOverviewSort,
  type DemographicStudyParticipant,
} from '@/services/demographics.service'

type StudyOption = {
  id: number
  slug: string | null
  description: string | null
}
type ParticipantSummary = {
  participantCount: number
  withDemographicsCount: number
  withoutDemographics: DemographicStudyParticipant[]
}

const OVERVIEW_PATH = '/demographics/overview'

const DEFAULT_FILTERS: DemographicOverviewFilters = {
  studyId: null,
  search: '',
  user: '',
  questionId: null,
  answerId: null,
  fromDate: '',
  toDate: '',
  includeRemoved: false,
}

const TEXT_DEBOUNCE_MS = 300
// Study select and the two date inputs below it share this width so they line up.
const LEFT_COLUMN_WIDTH = 'md:w-[23rem]'
const PAGE_SIZES = [25, 50, 100]

function parseStudyId(value: string | null) {
  const id = Number(value)
  return value && Number.isSafeInteger(id) && id > 0 ? id : null
}

function studyLabel(study: StudyOption | undefined, id: number) {
  if (!study) return `Study ${id}`
  return study.slug?.trim()
    ? `#${study.id} · ${study.slug}`
    : `Study ${study.id}`
}

export default function DemographicsOverview() {
  const { toast } = useToast()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [questions, setQuestions] = useState<DemographicQuestion[]>([])
  const [studies, setStudies] = useState<StudyOption[]>([])
  // A study can be preselected with ?study=<id>, e.g. from a study's page.
  const [filters, setFilters] = useState(() => ({
    ...DEFAULT_FILTERS,
    studyId: parseStudyId(searchParams.get('study')),
  }))
  const [participantResult, setParticipantResult] = useState<{
    studyId: number | null
    summary: ParticipantSummary | null
  }>({ studyId: null, summary: null })
  const [showMissing, setShowMissing] = useState(false)
  // The search box updates immediately; the query uses a debounced copy.
  const [searchInput, setSearchInput] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [sort, setSort] = useState<DemographicOverviewSort>(
    DEFAULT_OVERVIEW_SORT
  )
  const [rows, setRows] = useState<DemographicOverviewRow[]>([])
  const [total, setTotal] = useState(0)
  // Key of the request whose result is on screen; loading while it differs
  // from the current request's key.
  const [rowsKey, setRowsKey] = useState('')
  const [summaryResult, setSummaryResult] = useState<{
    key: string
    counts: DemographicAnswerCount[]
  }>({ key: '', counts: [] })
  const requestRef = useRef('')
  const summaryRequestRef = useRef('')

  useEffect(() => {
    Promise.all([
      DemographicsService.listQuestions(),
      DemographicsService.listStudies(),
    ])
      .then(([questionRows, studyRows]) => {
        setQuestions(questionRows)
        setStudies(studyRows)
      })
      .catch((error) =>
        toast({
          title: 'Unable to load questions and studies',
          description: errorMessage(error),
          variant: 'destructive',
        })
      )
  }, [toast])

  useEffect(() => {
    const timer = setTimeout(() => {
      if (filters.search === searchInput) return
      setFilters((current) => ({ ...current, search: searchInput }))
      setPage(1)
    }, TEXT_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchInput, filters.search])

  const requestKey = JSON.stringify([filters, page, pageSize, sort])
  useEffect(() => {
    requestRef.current = requestKey
    const [requestFilters, requestPage, requestPageSize, requestSort] =
      JSON.parse(requestKey) as [
        DemographicOverviewFilters,
        number,
        number,
        DemographicOverviewSort,
      ]
    DemographicsService.searchResponses(
      requestFilters,
      requestPage,
      requestPageSize,
      requestSort
    )
      .then((result) => {
        if (requestKey !== requestRef.current) return
        setRows(result.rows)
        setTotal(result.total)
        setRowsKey(requestKey)
      })
      .catch((error) => {
        if (requestKey !== requestRef.current) return
        setRows([])
        setTotal(0)
        setRowsKey(requestKey)
        toast({
          title: 'Unable to load responses',
          description: errorMessage(error),
          variant: 'destructive',
        })
      })
  }, [requestKey, toast])
  const loading = rowsKey !== requestKey

  const { studyId, questionId, fromDate, toDate, includeRemoved } = filters
  const summaryKey =
    questionId === null
      ? ''
      : JSON.stringify([questionId, studyId, fromDate, toDate, includeRemoved])
  useEffect(() => {
    summaryRequestRef.current = summaryKey
    if (!summaryKey) return
    const [id, study, from, to, removed] = JSON.parse(summaryKey) as [
      number,
      number | null,
      string,
      string,
      boolean,
    ]
    DemographicsService.questionAnswerCounts(id, {
      studyId: study,
      fromDate: from,
      toDate: to,
      includeRemoved: removed,
    })
      .then((counts) => {
        if (summaryKey === summaryRequestRef.current)
          setSummaryResult({ key: summaryKey, counts })
      })
      .catch((error) => {
        if (summaryKey !== summaryRequestRef.current) return
        setSummaryResult({ key: summaryKey, counts: [] })
        toast({
          title: 'Unable to load answer counts',
          description: errorMessage(error),
          variant: 'destructive',
        })
      })
  }, [summaryKey, toast])
  const summaryLoading = !!summaryKey && summaryResult.key !== summaryKey
  const summary = useMemo(
    () => (summaryKey ? summaryResult.counts : []),
    [summaryKey, summaryResult.counts]
  )

  useEffect(() => {
    if (studyId === null) return
    let current = true
    DemographicsService.studyParticipantSummary(studyId)
      .then((summary) => {
        if (current) setParticipantResult({ studyId, summary })
      })
      .catch((error) => {
        if (!current) return
        setParticipantResult({ studyId, summary: null })
        toast({
          title: 'Unable to load study participants',
          description: errorMessage(error),
          variant: 'destructive',
        })
      })
    return () => {
      current = false
    }
  }, [studyId, toast])
  const participantsLoading =
    studyId !== null && participantResult.studyId !== studyId
  const participants =
    studyId !== null && participantResult.studyId === studyId
      ? participantResult.summary
      : null
  const selectedStudy = studies.find((item) => item.id === studyId)

  /** Sort by a column: a new column starts descending; the same one flips. */
  const sortBy = (column: DemographicOverviewSort['column']) => {
    setSort((current) =>
      current.column === column
        ? { column, direction: current.direction === 'desc' ? 'asc' : 'desc' }
        : { column, direction: 'desc' }
    )
    setPage(1)
  }

  /** Change filters and go back to the first page. */
  const update = (patch: Partial<DemographicOverviewFilters>) => {
    setFilters((current) => ({ ...current, ...patch }))
    setPage(1)
  }

  /** Select a study and keep it in the URL so the view can be shared. */
  const selectStudy = (id: number | null) => {
    update({ studyId: id })
    setShowMissing(false)
    router.replace(
      id === null ? OVERVIEW_PATH : `${OVERVIEW_PATH}?study=${id}`,
      {
        scroll: false,
      }
    )
  }

  const selectedQuestion = questions.find((item) => item.id === questionId)
  const summaryTotal = summary.reduce((sum, item) => sum + item.count, 0)
  const summaryMax = Math.max(1, ...summary.map((item) => item.count))

  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const hasFilters =
    filters.studyId !== null ||
    searchInput !== '' ||
    filters.questionId !== null ||
    filters.answerId !== null ||
    filters.fromDate !== '' ||
    filters.toDate !== '' ||
    filters.includeRemoved

  const reset = () => {
    setSearchInput('')
    setFilters(DEFAULT_FILTERS)
    setPage(1)
    setShowMissing(false)
    if (studyId !== null) router.replace(OVERVIEW_PATH, { scroll: false })
  }

  return (
    <div className="page-shell">
      <div className="page-header">
        <h1 className="page-title">Demographics Overview</h1>
        {studyId !== null && (
          <p className="page-subtitle">
            {`Demographic responses from participants of ${studyLabel(selectedStudy, studyId)}.`}
          </p>
        )}
      </div>

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-col gap-3 md:flex-row">
            <div className={cn('shrink-0', LEFT_COLUMN_WIDTH)}>
              <FilterField label="Study">
                <NativeSelect
                  value={studyId === null ? '' : String(studyId)}
                  onChange={(value) => selectStudy(parseStudyId(value))}
                  options={[
                    { value: '', label: 'All users (no study)' },
                    // Keep a preselected study visible before the list loads.
                    ...(studyId !== null && !selectedStudy
                      ? [{ value: String(studyId), label: `Study ${studyId}` }]
                      : []),
                    ...studies.map((item) => ({
                      value: String(item.id),
                      label: studyLabel(item, item.id),
                    })),
                  ]}
                />
              </FilterField>
            </div>
            <div className="min-w-0 flex-1">
              <FilterField label="Search">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    type="search"
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder="Search by question, answer, user name, email, user Id, or response Id…"
                    className="pl-9"
                  />
                </div>
              </FilterField>
            </div>
          </div>

          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <div className={cn('grid grid-cols-2 gap-3', LEFT_COLUMN_WIDTH)}>
              <FilterField label="Answered from (UTC)">
                <Input
                  type="date"
                  value={filters.fromDate}
                  max={filters.toDate || undefined}
                  onChange={(event) => update({ fromDate: event.target.value })}
                  className="w-full"
                />
              </FilterField>
              <FilterField label="Answered to (UTC)">
                <Input
                  type="date"
                  value={filters.toDate}
                  min={filters.fromDate || undefined}
                  onChange={(event) => update({ toDate: event.target.value })}
                  className="w-full"
                />
              </FilterField>
            </div>
            <Button
              variant="outline"
              onClick={reset}
              disabled={!hasFilters}
              className="gap-2"
            >
              <RotateCcw className="h-4 w-4" />
              Reset filters
            </Button>
          </div>
        </CardContent>
      </Card>

      {studyId !== null && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-muted-foreground" />
                <h2 className="text-base font-semibold">
                  {studyLabel(selectedStudy, studyId)} participants
                </h2>
              </div>
              {participants && participants.participantCount > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowMissing((value) => !value)}
                  aria-expanded={showMissing}
                  className="gap-1"
                >
                  {showMissing ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                  {showMissing ? 'Hide' : 'Show'} participant stats
                </Button>
              )}
            </div>
            {participantsLoading ? (
              <p className="text-sm text-muted-foreground">
                Loading participants…
              </p>
            ) : !participants ? (
              <p className="text-sm text-muted-foreground">
                Participants could not be loaded.
              </p>
            ) : participants.participantCount === 0 ? (
              <p className="text-sm text-muted-foreground">
                No one has taken part in this study yet.
              </p>
            ) : (
              showMissing && (
                <div className="space-y-3 animate-in fade-in-0 slide-in-from-top-1">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Stat
                      label="Participants"
                      value={participants.participantCount}
                    />
                    <Stat
                      label="Answered demographics"
                      value={participants.withDemographicsCount}
                      total={participants.participantCount}
                    />
                    <Stat
                      label="No demographics"
                      value={participants.withoutDemographics.length}
                      total={participants.participantCount}
                    />
                  </div>
                  {participants.withoutDemographics.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Every participant has answered demographics.
                    </p>
                  ) : (
                    <>
                      <h3 className="text-sm font-medium">
                        Participants without demographics
                      </h3>
                      <div className="table-shell max-h-96 overflow-auto">
                        <table className="table-base w-full">
                          <thead className="table-head">
                            <tr>
                              <th>User Id</th>
                              <th>Name</th>
                              <th>Email</th>
                              <th>Joined UTC</th>
                            </tr>
                          </thead>
                          <tbody>
                            {participants.withoutDemographics.map((item) => (
                              <tr key={item.userId}>
                                <td className="font-mono text-xs text-muted-foreground">
                                  {item.userId}
                                </td>
                                <td>{item.name ?? '—'}</td>
                                <td>{item.email ?? '—'}</td>
                                <td className="whitespace-nowrap text-xs text-muted-foreground">
                                  {formatUtc(item.joinedAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>
              )
            )}
          </CardContent>
        </Card>
      )}

      {selectedQuestion && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold">
                {selectedQuestion.question}
              </h2>
              <span className="text-sm text-muted-foreground">
                {summaryLoading
                  ? 'Counting…'
                  : `${summaryTotal} ${summaryTotal === 1 ? 'response' : 'responses'}`}
                {studyId !== null && ' from study participants'}
                {(filters.fromDate || filters.toDate) && ' in date range'}
              </span>
            </div>
            {!summaryLoading && summary.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No answers are mapped to this question.
              </p>
            ) : (
              <ul className="space-y-1">
                {summary.map((item) => {
                  const active = filters.answerId === item.answerId
                  const percent = summaryTotal
                    ? Math.round((item.count / summaryTotal) * 100)
                    : 0
                  return (
                    <li key={item.answerId}>
                      <button
                        type="button"
                        onClick={() =>
                          update({ answerId: active ? null : item.answerId })
                        }
                        aria-pressed={active}
                        title={
                          active
                            ? 'Show all answers'
                            : `Show only “${item.answer}” responses`
                        }
                        className={cn(
                          'grid w-full grid-cols-[minmax(8rem,14rem)_1fr_5.5rem] items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted',
                          active && 'bg-muted ring-1 ring-primary'
                        )}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span className="truncate">{item.answer}</span>
                          {item.removed && (
                            <Badge variant="outline" className="shrink-0">
                              Removed
                            </Badge>
                          )}
                        </span>
                        <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                          <span
                            className="block h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
                            style={{
                              width: `${(item.count / summaryMax) * 100}%`,
                            }}
                          />
                        </span>
                        <span className="text-right tabular-nums text-muted-foreground">
                          {item.count} · {percent}%
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="table-shell overflow-x-auto">
            <table className="table-base w-full">
              <thead className="table-head">
                <tr>
                  <th className="w-20" aria-sort={ariaSort(sort, 'id')}>
                    <SortHeader
                      label="Id"
                      column="id"
                      sort={sort}
                      onSort={sortBy}
                    />
                  </th>
                  <th aria-sort={ariaSort(sort, 'user')}>
                    <SortHeader
                      label="User"
                      column="user"
                      sort={sort}
                      onSort={sortBy}
                    />
                  </th>
                  <th>
                    <ColumnFilter
                      label="Question"
                      value={questionId === null ? '' : String(questionId)}
                      onChange={(value) =>
                        update({
                          questionId: value === '' ? null : Number(value),
                          answerId: null,
                        })
                      }
                      allLabel="All questions"
                      options={questions.map((item) => ({
                        value: String(item.id),
                        label: item.question,
                      }))}
                    />
                  </th>
                  <th>
                    <ColumnFilter
                      label="Answer"
                      value={
                        filters.answerId === null
                          ? ''
                          : String(filters.answerId)
                      }
                      onChange={(value) =>
                        update({
                          answerId: value === '' ? null : Number(value),
                        })
                      }
                      allLabel="All answers"
                      disabled={questionId === null}
                      disabledHint="Select a question first"
                      loading={summaryLoading}
                      emptyLabel="No answers for this question"
                      options={summary.map((item) => ({
                        value: String(item.answerId),
                        label: item.answer,
                        detail: String(item.count),
                      }))}
                    />
                  </th>
                  <th>Answered UTC</th>
                </tr>
              </thead>
              <tbody className={cn(loading && rows.length > 0 && 'opacity-60')}>
                {loading && rows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="text-muted-foreground">
                      Loading…
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="text-muted-foreground">
                      No responses match these filters.
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={row.id}>
                      <td className="tabular-nums text-muted-foreground">
                        {row.id}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="text-left hover:underline"
                          title="Show only this user's responses"
                          onClick={() => setSearchInput(row.userId)}
                        >
                          <div>{row.userLabel}</div>
                          {row.userEmail && row.userEmail !== row.userLabel && (
                            <div className="text-xs text-muted-foreground">
                              {row.userEmail}
                            </div>
                          )}
                        </button>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="text-left hover:underline"
                          title="Show only this question"
                          onClick={() =>
                            update({
                              questionId: row.questionId,
                              answerId: null,
                            })
                          }
                        >
                          {row.question}
                        </button>
                      </td>
                      <td>
                        <span className="flex flex-wrap items-center gap-2">
                          {row.answer}
                          {row.mappingRemoved && (
                            <Badge variant="outline">Removed</Badge>
                          )}
                        </span>
                      </td>
                      <td className="whitespace-nowrap text-xs text-muted-foreground">
                        {formatUtc(row.answeredAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span>
                {total
                  ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total} responses`
                  : '0 responses'}
              </span>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="demographics-include-removed"
                  checked={filters.includeRemoved}
                  onCheckedChange={(checked) =>
                    update({ includeRemoved: checked === true })
                  }
                />
                <Label
                  htmlFor="demographics-include-removed"
                  className="text-xs font-normal text-muted-foreground"
                >
                  Include removed answer pairings
                </Label>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:justify-end">
              <span>Rows</span>
              <NativeSelect
                value={String(pageSize)}
                onChange={(value) => {
                  setPageSize(Number(value))
                  setPage(1)
                }}
                options={PAGE_SIZES.map((size) => ({
                  value: String(size),
                  label: String(size),
                }))}
                className="w-20"
              />
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage((value) => value - 1)}
                className="min-w-24 bg-background"
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={2.5} />
                Previous
              </Button>
              <span className="min-w-20 text-center">
                {page} / {pageCount}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pageCount || loading}
                onClick={() => setPage((value) => value + 1)}
                className="min-w-24 bg-background"
              >
                Next
                <ChevronRight className="h-4 w-4" strokeWidth={2.5} />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function Stat({
  label,
  value,
  total,
}: {
  label: string
  value: number
  total?: number
}) {
  return (
    <div className="rounded-lg border bg-muted/30 px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold tabular-nums">
        {value}
        {total ? (
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            {Math.round((value / total) * 100)}%
          </span>
        ) : null}
      </div>
    </div>
  )
}

function ariaSort(
  sort: DemographicOverviewSort,
  column: DemographicOverviewSort['column']
) {
  if (sort.column !== column) return undefined
  return sort.direction === 'asc' ? 'ascending' : 'descending'
}

/** Column header that sorts the table; shows an arrow for the active direction. */
function SortHeader({
  label,
  column,
  sort,
  onSort,
}: {
  label: string
  column: DemographicOverviewSort['column']
  sort: DemographicOverviewSort
  onSort: (column: DemographicOverviewSort['column']) => void
}) {
  const active = sort.column === column
  const ascending = active && sort.direction === 'asc'
  const next = active && !ascending ? 'ascending' : 'descending'
  return (
    <button
      type="button"
      onClick={() => onSort(column)}
      title={`Sort by ${label.toLowerCase()}, ${next}`}
      className={cn(
        '-mx-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-1 uppercase tracking-wider transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active && 'text-primary'
      )}
    >
      {label}
      {ascending ? (
        <ArrowUp className="h-3.5 w-3.5" />
      ) : (
        <ArrowDown className={cn('h-3.5 w-3.5', !active && 'opacity-40')} />
      )}
    </button>
  )
}

/** Column header that opens a single-choice filter menu. */
function ColumnFilter({
  label,
  value,
  onChange,
  options,
  allLabel,
  disabled = false,
  disabledHint,
  loading = false,
  emptyLabel = 'No options',
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string; detail?: string }[]
  allLabel: string
  disabled?: boolean
  disabledHint?: string
  loading?: boolean
  emptyLabel?: string
}) {
  const active = value !== ''
  const selected = options.find((option) => option.value === value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        title={
          disabled
            ? disabledHint
            : selected
              ? `Filtered: ${selected.label}`
              : `Filter by ${label.toLowerCase()}`
        }
        className={cn(
          'inline-flex items-center gap-1 rounded-md px-1.5 py-1 -mx-1.5 uppercase tracking-wider transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent data-[state=open]:bg-muted',
          active && 'text-primary'
        )}
      >
        {label}
        {active ? (
          <Filter className="h-3.5 w-3.5 fill-current" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-80 w-80 overflow-y-auto normal-case tracking-normal"
      >
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          Filter by {label.toLowerCase()}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          <DropdownMenuRadioItem value="">{allLabel}</DropdownMenuRadioItem>
          {loading ? (
            <div className="px-8 py-1.5 text-sm text-muted-foreground">
              Loading…
            </div>
          ) : options.length === 0 ? (
            <div className="px-8 py-1.5 text-sm text-muted-foreground">
              {emptyLabel}
            </div>
          ) : (
            options.map((option) => (
              <DropdownMenuRadioItem
                key={option.value}
                value={option.value}
                className="items-start"
              >
                <span className="flex-1">{option.label}</span>
                {option.detail && (
                  <span className="ml-3 tabular-nums text-xs text-muted-foreground">
                    {option.detail}
                  </span>
                )}
              </DropdownMenuRadioItem>
            ))
          )}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function FilterField({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  )
}

function NativeSelect({
  value,
  onChange,
  options,
  className = '',
}: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  className?: string
}) {
  return (
    <select
      className={`h-10 w-full rounded-md border border-input bg-background px-3 text-sm ${className}`}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message) return message
  }
  return 'An unknown database error occurred.'
}

function formatUtc(value: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date
    .toISOString()
    .replace('T', ' ')
    .replace(/\.\d{3}Z$/, '')
}
