import Link from 'next/link'
import { Badge } from '@/components/ui/badge'
import type { FlavorSource, StudyAnalytics } from '@/services/study-results.service'

export const FLAVOR_SOURCE_LABELS: Record<FlavorSource, string> = {
  direct: 'Recorded flavor', imported: 'Imported label', unknown: 'Unknown',
}

/** A comparison needs at least two attributed flavors; otherwise it repeats the overview. */
export function hasFlavorComparison(analytics: StudyAnalytics) {
  return analytics.flavors.groups.filter(group => group.attribution.source !== 'unknown').length >= 2
}

export default function StudyFlavorBreakdown({ analytics }: { analytics: StudyAnalytics }) {
  if (!hasFlavorComparison(analytics)) return null
  const { groups } = analytics.flavors

  return (
    <section aria-labelledby="study-flavors-heading" className="space-y-3 border-t pt-4 animate-in fade-in-0 slide-in-from-bottom-2">
      <h2 id="study-flavors-heading" className="text-xl font-semibold">Flavor breakdown</h2>
      <div className="table-shell overflow-x-auto">
        <table className="table-base min-w-full">
          <caption className="sr-only">Humor flavors in this study with captions, participants, ratings and Funny percentage.</caption>
          <thead>
            <tr>
              <th scope="col">Id</th>
              <th scope="col">Humor flavor</th>
              <th scope="col">Source</th>
              <th scope="col" className="text-right">Captions</th>
              <th scope="col" className="text-right">Participants</th>
              <th scope="col" className="text-right">Ratings</th>
              <th scope="col" className="text-right">Funny %</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(group => (
              <tr key={group.attribution.key}>
                <td className="font-sans text-xs">
                  {group.attribution.source === 'direct' ? (
                    <Link className="text-primary underline underline-offset-4" href={`/humor-flavor/${group.attribution.flavorId}/steps`}>
                      {group.attribution.flavorId}
                    </Link>
                  ) : group.attribution.importedId ? `Source ${group.attribution.importedId}` : '—'}
                </td>
                <td className="min-w-48 max-w-xs break-words font-medium">{group.attribution.label}</td>
                <td><Badge variant="outline">{FLAVOR_SOURCE_LABELS[group.attribution.source]}</Badge></td>
                <td className="text-right tabular-nums">{group.captions.toLocaleString()}</td>
                <td className="text-right tabular-nums">{group.uniqueParticipants.toLocaleString()}</td>
                <td className="text-right tabular-nums">{group.totalRatings.toLocaleString()}</td>
                <td className="text-right tabular-nums">
                  {group.funnyOfViewersPercent === null ? '—' : `${group.funnyOfViewersPercent.toFixed(1)}%`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Participants can overlap across flavors.</p>
    </section>
  )
}
