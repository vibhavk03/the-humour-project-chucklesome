'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardTitle, CardDescription } from '@/components/ui/card'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { Info } from 'lucide-react'
import LikeSplit from '@/components/LikeSplit'
import {
  StudyResultsService, STUDY_MIN_VIEW_OPTIONS, STUDY_SORT_OPTIONS, sortStudyLeaderboard,
  type StudyAnalytics, type StudyLeaderboardSort,
} from '@/services/study-results.service'
import StudyOverview from '@/components/study/StudyOverview'
import StudyFlavorBreakdown, { FLAVOR_SOURCE_LABELS } from '@/components/study/StudyFlavorBreakdown'
import CaptionThumbnail from '@/components/study/CaptionThumbnail'

const PAGE_SIZE = 20

const SORT_CAPTIONS: Record<StudyLeaderboardSort, string> = {
  split: 'Study caption results, sorted by split score ascending, then viewers descending.',
  views: 'Study caption results, sorted by viewers descending, then split score ascending.',
  funny: 'Study caption results, sorted by Funny % of viewers descending, then viewers descending.',
  notFunny: 'Study caption results, sorted by Not funny share of viewers descending, then viewers descending.',
}

export default function StudyResults({ studyId }: { studyId: number }) {
  const [analytics, setAnalytics] = useState<StudyAnalytics | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState<StudyLeaderboardSort>('funny')
  const [minViews, setMinViews] = useState<number>(1)

  useEffect(() => {
    const controller = new AbortController()
    void StudyResultsService.getAnalytics(studyId, controller.signal).then(data => {
      if (!controller.signal.aborted) setAnalytics(data)
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load study results.')
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [studyId, refresh])

  function reload() {
    setLoading(true)
    setError(null)
    setAnalytics(null)
    setPage(1)
    setRefresh(value => value + 1)
  }

  const rows = useMemo(() => analytics?.rows ?? [], [analytics])
  const filtered = useMemo(() => sortStudyLeaderboard(rows.filter(row => row.viewers >= minViews), sort),
    [rows, minViews, sort])
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pages)
  const firstRank = (safePage - 1) * PAGE_SIZE + 1
  const visible = filtered.slice(firstRank - 1, safePage * PAGE_SIZE)
  const totalRatings = rows.reduce((total, row) => total + row.totalRatings, 0)
  const totalViews = rows.reduce((total, row) => total + row.viewers, 0)
  const sortOption = STUDY_SORT_OPTIONS.find(option => option.value === sort)
  const ariaSort = (column: StudyLeaderboardSort) => sort === column ? (column === 'split' ? 'ascending' : 'descending') : undefined

  return (
    <Card className="animate-in fade-in-0 slide-in-from-bottom-2">
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-2">
            <CardTitle>Study results</CardTitle>
            <CardDescription>
              The caption leaderboard ranks this study’s captions by how the participants who saw each caption responded
              (not app-wide likes). Participants can only rate a caption Funny or skip it, so Funny % is Funny ratings ÷ viewers,
              and every viewer who didn’t rate it Funny counts as Not funny.
              Each participant’s latest rating per caption in this study counts once.
              Ratings are grouped as Funny or Not funny.
            </CardDescription>
          </div>
          <Button variant="outline" disabled={loading} onClick={reload}>
            Refresh results
          </Button>
        </div>
        {loading ? (
          <div role="status" className="py-10 text-center text-sm text-muted-foreground">
            <div aria-hidden="true" className="mx-auto mb-2 h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            Loading study results…
          </div>
        ) : error ? (
          <div role="alert" className="space-y-3 rounded-md border border-destructive/30 p-4">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" onClick={reload}>Try again</Button>
          </div>
        ) : analytics ? (
          <>
            <StudyOverview analytics={analytics} />
            <StudyFlavorBreakdown analytics={analytics} />
            <h2 className="border-t pt-4 text-xl font-semibold">Caption leaderboard</h2>
            {!rows.length ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No captions are attached to this study yet.</p>
            ) : <>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span id="study-sort-label">Sort by</span>
                <ToggleGroup type="single" aria-labelledby="study-sort-label" value={sort}
                  onValueChange={value => { if (!value) return; setSort(value as StudyLeaderboardSort); setPage(1) }}>
                  {STUDY_SORT_OPTIONS.map(option => (
                    <ToggleGroupItem key={option.value} value={option.value} size="sm">{option.label}</ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span id="study-min-views-label">Minimum viewers per caption</span>
                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button type="button" aria-label="What does minimum viewers mean?"
                        className="rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <Info aria-hidden="true" className="h-4 w-4" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-xs text-left leading-relaxed">
                      Hides captions seen by fewer participants in this study than the number you pick. A caption
                      with only a few viewers can look perfectly split or loved by chance, so a higher minimum gives a
                      more reliable ranking but a shorter list. 1 shows every caption someone has seen.
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
                <ToggleGroup type="single" aria-labelledby="study-min-views-label" value={String(minViews)}
                  onValueChange={value => { if (!value) return; setMinViews(Number(value)); setPage(1) }}>
                  {STUDY_MIN_VIEW_OPTIONS.map(option => (
                    <ToggleGroupItem key={option} value={String(option)} size="sm">{option}</ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            </div>
            <p className="text-sm text-muted-foreground" role="status">
              {rows.length} captions · {totalViews} caption views · {totalRatings} ratings.{' '}
              {totalViews === 0 ? 'No one has seen these captions yet.' : <>
                {sortOption?.description}
                {sort === 'split' && ' A split score of 0 means exactly half the viewers rated it Funny; 1 means every viewer agreed.'}
                {` Showing ${filtered.length} captions seen by at least ${minViews} participant${minViews === 1 ? '' : 's'}. Compare viewer counts before drawing conclusions.`}
                {!analytics.viewsAvailable && ' Caption views could not be loaded, so viewers only counts participants who rated, and skips are missing.'}
              </>}
            </p>
            {!filtered.length ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {`No captions have been seen by at least ${minViews} participant${minViews === 1 ? '' : 's'}.`}
              </p>
            ) : <>
            <div key={`${sort}-${minViews}-${safePage}`} className="table-shell overflow-x-auto animate-in fade-in-0 slide-in-from-bottom-2">
              <table className="table-base min-w-full">
                <caption className="sr-only">{SORT_CAPTIONS[sort]}</caption>
                <thead>
                  <tr>
                    <th scope="col">Id</th>
                    <th scope="col" className="text-right">Rank</th>
                    <th scope="col">Image</th>
                    <th scope="col">Caption</th>
                    <th scope="col">Humor flavor</th>
                    <th scope="col" className="text-right" aria-sort={ariaSort('views')}>Viewers</th>
                    <th scope="col" aria-sort={ariaSort('notFunny')}>
                      Funny vs. Not funny
                      <span className="block text-xs font-normal text-muted-foreground">Not funny includes skips</span>
                    </th>
                    <th scope="col" className="text-right" aria-sort={ariaSort('funny')}>Funny % of viewers</th>
                    <th scope="col" className="text-right" aria-sort={ariaSort('split')}>Split score</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row, index) => (
                    <tr key={row.captionId}>
                      <td className="font-sans text-xs">
                        <Link className="text-primary underline underline-offset-4" href={`/caption/${row.captionId}`}>{row.captionId}</Link>
                      </td>
                      <td className="text-right tabular-nums text-muted-foreground">{firstRank + index}</td>
                      <td>
                        <CaptionThumbnail imageId={row.imageId} url={row.imageUrl} description={row.imageDescription} />
                      </td>
                      <td className="min-w-64 max-w-xl whitespace-pre-wrap break-words">{row.content}</td>
                      <td>
                        {row.flavor}
                        <span className="mt-1 block text-xs text-muted-foreground">{FLAVOR_SOURCE_LABELS[row.attribution.source]}</span>
                      </td>
                      <td className="text-right tabular-nums">{row.viewers}</td>
                      <td>
                        <LikeSplit percent={row.funnyOfViewersPercent}
                          positive={row.funny} negative={row.notFunny} positiveLabel="funny" negativeLabel="not funny" />
                      </td>
                      <td className="whitespace-nowrap text-right tabular-nums">
                        {row.funnyOfViewersPercent === null ? '—' : `${row.funnyOfViewersPercent.toFixed(1)}%`}
                      </td>
                      <td className="text-right tabular-nums">{row.splitScore === null ? '—' : row.splitScore.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
                <span>Showing ranks {firstRank}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of {filtered.length} captions</span>
                <div className="flex items-center gap-3">
                  <Button variant="outline" size="sm" disabled={safePage === 1} onClick={() => setPage(safePage - 1)}>Previous</Button>
                  <span>Page {safePage} of {pages}</span>
                  <Button variant="outline" size="sm" disabled={safePage === pages} onClick={() => setPage(safePage + 1)}>Next</Button>
                </div>
              </div>
            )}
            </>}
            </>}
          </>
        ) : null}
      </CardContent>
    </Card>
  )
}
