'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { Info } from 'lucide-react'
import CaptionThumbnail from '@/components/study/CaptionThumbnail'
import { useToast } from '@/hooks/use-toast'
import {
  CaptionLeaderboardsService,
  MIN_VOTE_OPTIONS,
  SORT_OPTIONS,
  type LeaderboardPage,
  type LeaderboardRow,
  type LeaderboardSort,
} from '@/services/caption-leaderboards.service'

const PAGE_SIZE = 25

const SORT_CAPTIONS: Record<LeaderboardSort, string> = {
  split:
    'Captions sorted by split score ascending, then total votes descending.',
  votes:
    'Captions sorted by total votes descending, then split score ascending.',
  likes: 'Captions sorted by likes descending, then total votes descending.',
  dislikes:
    'Captions sorted by dislikes descending, then total votes descending.',
}

function LikeSplit({ row }: { row: LeaderboardRow }) {
  if (row.likePercent === null)
    return <span className="text-muted-foreground">—</span>
  const likes = Math.round(row.likePercent)
  return (
    <div className="min-w-36 space-y-1">
      <div
        className="flex h-2 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`${row.likePercent.toFixed(1)}% likes`}
      >
        <div
          className="bg-emerald-500 transition-all duration-500"
          style={{ width: `${row.likePercent}%` }}
        />
        <div
          className="bg-rose-500 transition-all duration-500"
          style={{ width: `${100 - row.likePercent}%` }}
        />
      </div>
      <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
        <span>
          {row.likes?.toLocaleString()} likes · {likes}%
        </span>
        <span>{row.dislikes?.toLocaleString()} dislikes</span>
      </div>
    </div>
  )
}

export default function CaptionLeaderboardsPage() {
  const { toast } = useToast()
  const [sort, setSort] = useState<LeaderboardSort>('split')
  const [minVotes, setMinVotes] = useState<number>(20)
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<LeaderboardPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await CaptionLeaderboardsService.getLeaderboard({
        page,
        pageSize: PAGE_SIZE,
        minVotes,
        sort,
      })
      setResult(data)
    } catch (err) {
      setResult(null)
      setError(
        err instanceof Error ? err.message : 'Could not load the leaderboard.'
      )
    } finally {
      setLoading(false)
    }
  }, [minVotes, page, sort])

  useEffect(() => {
    void load()
  }, [load])

  const toggleFeatured = async (row: LeaderboardRow, next: boolean) => {
    setSaving((current) => new Set(current).add(row.id))
    try {
      const saved = await CaptionLeaderboardsService.setFeatured(row.id, next)
      setResult(
        (current) =>
          current && {
            ...current,
            rows: current.rows.map((item) =>
              item.id === row.id && item.details
                ? { ...item, details: { ...item.details, isFeatured: saved } }
                : item
            ),
          }
      )
      toast({ title: saved ? 'Caption featured' : 'Caption unfeatured' })
    } catch (err) {
      toast({
        title: 'Could not update caption',
        description: err instanceof Error ? err.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setSaving((current) => {
        const copy = new Set(current)
        copy.delete(row.id)
        return copy
      })
    }
  }

  const rows = result?.rows ?? []
  const firstRank = (page - 1) * PAGE_SIZE + 1
  const sortOption = SORT_OPTIONS.find((option) => option.value === sort)
  const ariaSort = (column: LeaderboardSort) =>
    sort === column
      ? column === 'split'
        ? 'ascending'
        : 'descending'
      : undefined

  return (
    <div className="page-shell">
      <div className="page-header">
        <h1 className="page-title">Caption Leaderboard</h1>
        <p className="page-subtitle">
          Captions ranked by global app votes (not study ratings). Only public
          captions on public images are included.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span id="sort-label">Sort by</span>
            <ToggleGroup
              type="single"
              aria-labelledby="sort-label"
              value={sort}
              onValueChange={(value) => {
                if (!value) return
                setSort(value as LeaderboardSort)
                setPage(1)
              }}
            >
              {SORT_OPTIONS.map((option) => (
                <ToggleGroupItem
                  key={option.value}
                  value={option.value}
                  size="sm"
                >
                  {option.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span id="min-votes-label">Minimum votes per caption</span>
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="What does minimum votes mean?"
                    className="rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Info aria-hidden="true" className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs text-left leading-relaxed">
                  Hides captions with fewer total votes (likes + dislikes) than
                  the number you pick. A caption with only a few votes can look
                  perfectly split or loved by chance, so a higher minimum gives
                  a more reliable ranking but a shorter list. 5 shows every
                  caption the leaderboard tracks.
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <ToggleGroup
              type="single"
              aria-labelledby="min-votes-label"
              value={String(minVotes)}
              onValueChange={(value) => {
                if (!value) return
                setMinVotes(Number(value))
                setPage(1)
              }}
            >
              {MIN_VOTE_OPTIONS.map((option) => (
                <ToggleGroupItem key={option} value={String(option)} size="sm">
                  {option}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <Button
            variant="outline"
            disabled={loading}
            onClick={() => void load()}
          >
            Refresh
          </Button>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        {sortOption?.description}
        {sort === 'split' &&
          ' A split score of 0 means exactly half the votes were likes; 1 means every vote agreed.'}
        {` Showing only captions with at least ${minVotes} votes${
          minVotes === MIN_VOTE_OPTIONS[0]
            ? ' (every caption the leaderboard tracks).'
            : '; captions with fewer votes are hidden so the ranking isn’t skewed by small samples.'
        }`}
      </p>

      {loading ? (
        <div
          role="status"
          className="py-10 text-center text-sm text-muted-foreground"
        >
          <div
            aria-hidden="true"
            className="mx-auto mb-2 h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent"
          />
          Loading leaderboard…
        </div>
      ) : error ? (
        <div
          role="alert"
          className="space-y-3 rounded-md border border-destructive/30 p-4"
        >
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : !rows.length ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {page > 1
            ? 'No more captions.'
            : `No captions have at least ${minVotes} votes.`}
        </p>
      ) : (
        <div
          key={`${sort}-${minVotes}-${page}`}
          className="space-y-4 animate-in fade-in-0 slide-in-from-bottom-2"
        >
          <div className="table-shell overflow-x-auto">
            <table className="table-base min-w-full">
              <caption className="sr-only">{SORT_CAPTIONS[sort]}</caption>
              <thead>
                <tr>
                  <th scope="col">Id</th>
                  <th scope="col" className="text-right">
                    Rank
                  </th>
                  <th scope="col">Image</th>
                  <th scope="col">Caption</th>
                  <th scope="col">Humor flavor</th>
                  <th
                    scope="col"
                    className="text-right"
                    aria-sort={ariaSort('votes')}
                  >
                    Total votes
                  </th>
                  <th
                    scope="col"
                    aria-sort={ariaSort('likes') ?? ariaSort('dislikes')}
                  >
                    Likes vs. dislikes
                  </th>
                  <th
                    scope="col"
                    className="text-right"
                    aria-sort={ariaSort('split')}
                  >
                    Split score
                  </th>
                  <th scope="col">Featured</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.id}>
                    <td className="font-sans text-xs">
                      <Link
                        className="text-primary underline underline-offset-4"
                        href={`/caption/${row.id}`}
                      >
                        {row.id}
                      </Link>
                    </td>
                    <td className="text-right tabular-nums text-muted-foreground">
                      {firstRank + index}
                    </td>
                    <td>
                      <CaptionThumbnail
                        imageId={row.details?.imageId ?? null}
                        url={row.imageUrl}
                        description={row.details?.imageDescription ?? null}
                      />
                    </td>
                    <td className="min-w-64 max-w-xl whitespace-pre-wrap break-words">
                      {row.content}
                    </td>
                    <td>
                      {row.details?.flavor ?? (
                        <span className="text-muted-foreground">Unknown</span>
                      )}
                    </td>
                    <td className="text-right tabular-nums">
                      {row.totalVotes.toLocaleString()}
                    </td>
                    <td>
                      <LikeSplit row={row} />
                    </td>
                    <td className="text-right tabular-nums">
                      {row.controversyScore === null
                        ? '—'
                        : row.controversyScore.toFixed(3)}
                    </td>
                    <td>
                      {row.details ? (
                        <Switch
                          checked={row.details.isFeatured}
                          disabled={saving.has(row.id)}
                          aria-label={`${row.details.isFeatured ? 'Unfeature' : 'Feature'} caption ${row.id}`}
                          onCheckedChange={(next) =>
                            void toggleFeatured(row, next)
                          }
                        />
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          Unavailable
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
            <span>
              Showing ranks {firstRank}–{firstRank + rows.length - 1}
            </span>
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                size="sm"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </Button>
              <span>Page {page}</span>
              <Button
                variant="outline"
                size="sm"
                disabled={!result?.hasMore}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
