import type { StudyAnalytics } from '@/services/study-results.service'

export default function StudyRatingOpportunities({ analytics }: { analytics: StudyAnalytics }) {
  const metrics = analytics.opportunities
  const number = (value: number | null) => value === null ? '—' : value.toLocaleString()
  const percent = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`
  const outcomes = [
    { label: 'Funny', count: metrics.funnyRatings, color: 'bg-primary' },
    // Participants can only rate Funny or skip, so Not funny is normally empty;
    // show it only if older data actually recorded some.
    ...(metrics.notFunnyRatings ? [{ label: 'Not funny', count: metrics.notFunnyRatings, color: 'bg-slate-500' }] : []),
    ...(metrics.otherRatings ? [{ label: 'Other', count: metrics.otherRatings, color: 'bg-amber-500' }] : []),
    { label: 'Unrated', count: metrics.potentialUnrated, color: 'bg-muted-foreground/40' },
  ]

  return (
    <section aria-labelledby="study-opportunities-heading" className="space-y-3 animate-in fade-in-0 slide-in-from-bottom-2">
      <h3 id="study-opportunities-heading" className="font-semibold">Captions and feedback</h3>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-background p-4">
          <dt className="text-sm text-muted-foreground">Captions</dt>
          <dd className="mt-2 text-3xl font-semibold tabular-nums">{number(metrics.availableCaptions)}</dd>
          <dd className="mt-2 text-xs text-muted-foreground">Attached to this study</dd>
        </div>
        <div className="rounded-lg border bg-background p-4">
          <dt className="text-sm text-muted-foreground">Possible ratings</dt>
          <dd className="mt-2 text-3xl font-semibold tabular-nums">{number(metrics.potentialRatings)}</dd>
          <dd className="mt-2 text-xs text-muted-foreground">
            {metrics.participationAvailable
              ? `${number(metrics.availableCaptions)} captions × ${number(metrics.observedParticipants)} participants (est.)`
              : 'Participants unavailable'}
          </dd>
        </div>
        <div className="rounded-lg border bg-background p-4">
          <dt className="text-sm text-muted-foreground">Funny ratings</dt>
          <dd className="mt-2 text-3xl font-semibold tabular-nums">{number(metrics.funnyRatings)}</dd>
          <dd className="mt-2 text-xs text-muted-foreground">
            {percent(metrics.funnyOfPotentialPercent)} of possible
          </dd>
        </div>
      </dl>
      {metrics.availableCaptions > 0 && !metrics.participationAvailable ? (
        <p role="status" className="text-sm text-muted-foreground">
          Participation records could not be loaded, so estimates are unavailable.
        </p>
      ) : metrics.availableCaptions > 0 && metrics.observedParticipants === 0 ? (
        <p className="text-sm text-muted-foreground">No participants recorded yet.</p>
      ) : null}
      {metrics.potentialRatings !== null && metrics.potentialRatings > 0 && (
        <div className="space-y-3 rounded-lg border bg-background p-4">
          <h4 className="text-sm font-medium">Outcomes</h4>
          <div aria-hidden="true" className="flex h-3 overflow-hidden rounded-full bg-muted">
            {outcomes.map(outcome => (
              <div key={outcome.label} className={`${outcome.color} h-full transition-all duration-500`}
                style={{ width: `${(outcome.count ?? 0) / metrics.potentialRatings! * 100}%` }} />
            ))}
          </div>
          <ul className="flex flex-wrap gap-x-10 gap-y-3">
            {outcomes.map(outcome => (
              <li key={outcome.label} className="flex items-start gap-2">
                <span aria-hidden="true" className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${outcome.color}`} />
                <div>
                  <p className="text-sm text-muted-foreground">{outcome.label}</p>
                  <p className="tabular-nums">
                    <span className="text-xl font-semibold">{percent((outcome.count ?? 0) / metrics.potentialRatings! * 100)}</span>
                    <span className="ml-2 text-sm text-muted-foreground">{number(outcome.count)}</span>
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
