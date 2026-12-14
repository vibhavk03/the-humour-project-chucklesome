import type { StudyAnalytics } from '@/services/study-results.service'
import StudyRatingOpportunities from '@/components/study/StudyRatingOpportunities'

export default function StudyOverview({ analytics }: { analytics: StudyAnalytics }) {
  const { rows, overview } = analytics
  const { ratingsPerCaption: counts } = overview
  const format = (value: number | null) => value === null ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: 1 })

  return (
    <section aria-labelledby="study-overview-heading" className="space-y-4 animate-in fade-in-0 slide-in-from-bottom-2">
      <h2 id="study-overview-heading" className="text-xl font-semibold">Study overview</h2>
      <StudyRatingOpportunities analytics={analytics} />
      <dl className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-background p-4">
          <dt className="text-sm text-muted-foreground">Participants who rated</dt>
          <dd className="mt-2 text-3xl font-semibold tabular-nums">{overview.uniqueParticipants.toLocaleString()}</dd>
          <dd className="mt-2 text-xs text-muted-foreground">Across {overview.totalRatings.toLocaleString()} counted ratings</dd>
        </div>
        <div className="rounded-lg border bg-background p-4">
          <dt className="text-sm text-muted-foreground">Rated-caption coverage</dt>
          <dd className="mt-2 text-3xl font-semibold tabular-nums">
            {overview.coveragePercent === null ? '—' : `${format(overview.coveragePercent)}%`}
          </dd>
          <dd className="mt-2 text-xs text-muted-foreground">
            {overview.ratedCaptions.toLocaleString()} of {overview.totalCaptions.toLocaleString()} captions rated ·{' '}
            {(overview.totalCaptions - overview.ratedCaptions).toLocaleString()} unrated
          </dd>
        </div>
        <div className="rounded-lg border bg-background p-4">
          <dt className="text-sm text-muted-foreground">Average ratings per caption</dt>
          <dd className="mt-2 text-3xl font-semibold tabular-nums">{format(counts.average)}</dd>
          <dd className="mt-2 text-xs text-muted-foreground">
            Median {format(counts.median)} · Range {format(counts.min)}–{format(counts.max)}
          </dd>
        </div>
      </dl>
      {overview.totalRatings === 0 && (
        <p role="status" className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          {rows.length ? 'No ratings yet.' : 'No captions attached yet.'}
        </p>
      )}
    </section>
  )
}
