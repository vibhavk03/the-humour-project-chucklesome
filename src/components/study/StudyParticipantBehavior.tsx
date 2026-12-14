'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardTitle } from '@/components/ui/card'
import { useTimeZone } from '@/components/TimeZoneContext'
import { Badge } from '@/components/ui/badge'
import {
  Tooltip as HelpTooltip, TooltipContent as HelpTooltipContent, TooltipProvider as HelpTooltipProvider, TooltipTrigger as HelpTooltipTrigger,
} from '@/components/ui/tooltip'
import { Info } from 'lucide-react'
import {
  CARELESS_FAST_MS, CARELESS_LIKED_PERCENT, CARELESS_MIN_SEEN, type CarelessReason,
} from '@/services/study-careless'
import {
  StudyParticipantBehaviorService,
  type ParticipantBehavior,
  type TimingSummary,
} from '@/services/study-participant-behavior.service'

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  const totalSeconds = Math.round(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return hours ? `${hours}h ${minutes}m` : `${minutes}m ${seconds}s`
}

const number = (value: number | null) => value === null ? '—' : value.toLocaleString()
const percent = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border bg-background p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-2 text-3xl font-semibold tabular-nums">{value}</dd>
      {note && <dd className="mt-2 text-xs text-muted-foreground">{note}</dd>}
    </div>
  )
}

function Meter({ label, value, detail }: { label: string; value: number; detail: string }) {
  return (
    <li>
      <div className="mb-1 flex justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-muted-foreground">{detail}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="h-full rounded-full bg-primary transition-all duration-700" style={{ width: `${Math.min(100, value)}%` }} />
      </div>
    </li>
  )
}

const REASON_LABELS: Record<CarelessReason, string> = { likedAll: 'Liked almost all', tooFast: 'Too fast' }
const FLAG_RULE = `Saw ${CARELESS_MIN_SEEN}+ captions and liked ≥${CARELESS_LIKED_PERCENT}%, or spent under ${CARELESS_FAST_MS / 1000} s per caption.`

function FlaggedParticipants({ data }: { data: ParticipantBehavior }) {
  return (
    <section aria-labelledby="flagged-heading" className="space-y-3">
      <div className="flex items-center gap-2">
        <h3 id="flagged-heading" className="font-semibold">Possibly careless</h3>
        <HelpTooltipProvider delayDuration={150}>
          <HelpTooltip>
            <HelpTooltipTrigger asChild>
              <button type="button" aria-label={FLAG_RULE}
                className="rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Info aria-hidden="true" className="h-4 w-4" />
              </button>
            </HelpTooltipTrigger>
            <HelpTooltipContent side="right" align="start" collisionPadding={16} className="max-w-xs text-left leading-relaxed">{FLAG_RULE}</HelpTooltipContent>
          </HelpTooltip>
        </HelpTooltipProvider>
      </div>
      {data.flagged.length === 0 ? (
        <p className="text-sm text-muted-foreground">No one flagged.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {number(data.flagged.length)} of {number(data.raters.count)} raters flagged.
          </p>
          <div className="table-shell overflow-x-auto">
            <table className="table-base min-w-full">
              <caption className="sr-only">Participants flagged as possibly careless, with captions seen, share liked and median time per caption.</caption>
              <thead>
                <tr>
                  <th scope="col">Id</th>
                  <th scope="col">Participant</th>
                  <th scope="col" className="text-right">Seen</th>
                  <th scope="col" className="text-right">Liked</th>
                  <th scope="col" className="text-right">Time per caption</th>
                  <th scope="col">Reason</th>
                </tr>
              </thead>
              <tbody>
                {data.flagged.map(person => (
                  <tr key={person.profileId}>
                    <td className="font-sans text-xs" title={person.profileId}>{person.profileId.slice(0, 8)}</td>
                    <td>
                      <span className="block font-medium">{person.name ?? person.email ?? 'Unknown profile'}</span>
                      {person.name && person.email && <span className="block text-xs text-muted-foreground">{person.email}</span>}
                    </td>
                    <td className="text-right tabular-nums">{number(person.seen)}</td>
                    <td className="text-right tabular-nums">{percent(person.funnyPercent)}</td>
                    <td className="text-right tabular-nums">{formatDuration(person.medianMsPerCaption)}</td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {person.reasons.map(reason => <Badge key={reason} variant="outline">{REASON_LABELS[reason]}</Badge>)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}

function TimingCard({ title, description, timing }: { title: string; description: string; timing: TimingSummary }) {
  return (
    <section className="rounded-lg border bg-background p-4">
      <h3 className="font-semibold">{title}</h3>
      <p className="mb-4 mt-1 text-xs text-muted-foreground">{description}</p>
      {timing.usable === 0 ? (
        <p className="text-sm text-muted-foreground">
          {timing.events === 0 ? 'No events recorded.' : 'No usable timing recorded for these events.'}
        </p>
      ) : (
        <dl className="grid grid-cols-3 gap-3">
          {([['Median', timing.medianMs], ['90th pct.', timing.p90Ms], ['95th pct.', timing.p95Ms]] as const).map(([label, ms]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{formatDuration(ms)}</dd>
            </div>
          ))}
        </dl>
      )}
      {timing.usable > 0 && timing.coveragePercent !== null && timing.coveragePercent < 100 && (
        <p className="mt-4 text-xs text-muted-foreground">Based on {percent(timing.coveragePercent)} of events.</p>
      )}
    </section>
  )
}

export default function StudyParticipantBehavior({ studyId }: { studyId: number }) {
  const { timeZone } = useTimeZone()
  const [data, setData] = useState<ParticipantBehavior | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const controller = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    controller.current?.abort()
    const current = new AbortController()
    controller.current = current
    setLoading(true)
    setError(null)
    try {
      const result = await StudyParticipantBehaviorService.get(studyId, timeZone, current.signal)
      if (!current.signal.aborted) setData(result)
    } catch (cause) {
      if (current.signal.aborted) return
      setData(null)
      setError(cause instanceof Error ? cause.message : 'Could not load participant behavior.')
    } finally {
      if (!current.signal.aborted) setLoading(false)
    }
  }, [studyId, timeZone])

  useEffect(() => {
    void load()
    return () => controller.current?.abort()
  }, [load])

  return (
    <Card className="animate-in fade-in-0 slide-in-from-bottom-2">
      <CardContent className="space-y-6 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <CardTitle>Participant behavior</CardTitle>
          <Button variant="outline" disabled={loading} onClick={() => void load()}>Refresh</Button>
        </div>

        {loading ? (
          <div role="status" className="py-10 text-center text-sm text-muted-foreground">
            <div aria-hidden="true" className="mx-auto mb-2 h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            Loading participant behavior…
          </div>
        ) : error ? (
          <div role="alert" className="space-y-3 rounded-md border border-destructive/30 p-4">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" onClick={() => void load()}>Try again</Button>
          </div>
        ) : data ? (
          data.availableCaptions === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No captions are attached to this study yet.</p>
          ) : (
            <div className="space-y-6">
              <section aria-labelledby="participation-heading" className="space-y-3">
                <h3 id="participation-heading" className="font-semibold">Participation</h3>
                {!data.participation.available && (
                  <p className="text-sm text-muted-foreground">Participation records unavailable.</p>
                )}
                <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <Tile label="Started" value={data.participation.available ? number(data.participation.started) : '—'} />
                  <Tile label="Finished" value={data.participation.available ? number(data.participation.finished) : '—'}
                    note={data.participation.available ? `${percent(data.participation.finishRate)} of starters` : undefined} />
                  <Tile label="Median time in study" value={formatDuration(data.participation.medianDurationMs)} />
                  <Tile label="Participants who rated" value={number(data.raters.count)}
                    note={data.participation.available && data.participation.ratersWithoutParticipation
                      ? `${number(data.participation.ratersWithoutParticipation)} without a start record`
                      : data.raters.sessions !== null ? `${number(data.raters.sessions)} sessions` : undefined} />
                </dl>
              </section>

              <div className="grid gap-4 lg:grid-cols-2">
                <TimingCard title="Time to rate" description="From seeing a caption to rating it." timing={data.voteTiming} />
                <TimingCard title="Time per caption" description="Before moving to the next one." timing={data.navigationTiming} />
              </div>

              <div>
                <section aria-labelledby="contribution-heading" className="rounded-lg border bg-background p-4">
                  <h3 id="contribution-heading" className="font-semibold">How much each person rated</h3>
                  <p className="mb-4 mt-1 text-xs text-muted-foreground">
                    Share of the {number(data.availableCaptions)} captions each person rated.
                  </p>
                  {data.raters.count === 0 ? (
                    <p className="text-sm text-muted-foreground">No ratings yet.</p>
                  ) : (
                    <>
                      <ul className="space-y-3">
                        {data.raters.coverageBuckets.map(bucket => (
                          <Meter key={bucket.label} label={bucket.label} value={bucket.percent}
                            detail={`${number(bucket.participants)} · ${percent(bucket.percent)}`} />
                        ))}
                      </ul>
                      <p className="mt-4 text-sm">
                        Top 10% of raters gave <span className="font-semibold tabular-nums">{percent(data.raters.topTenPercentShare)}</span> of ratings.
                      </p>
                    </>
                  )}
                </section>

              </div>

              <FlaggedParticipants data={data} />

              <section aria-labelledby="activity-heading" className="rounded-lg border bg-background p-4">
                <h3 id="activity-heading" className="font-semibold">Activity by day</h3>
                <p className="mb-4 mt-1 text-xs text-muted-foreground">Ratings and raters per day ({timeZone}).</p>
                {data.activity.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No ratings yet.</p>
                ) : (
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={data.activity} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                        <XAxis dataKey="day" tick={{ fontSize: 12 }} minTickGap={24} />
                        <YAxis yAxisId="ratings" allowDecimals={false} tick={{ fontSize: 12 }} />
                        <YAxis yAxisId="raters" orientation="right" allowDecimals={false} tick={{ fontSize: 12 }} />
                        <Tooltip contentStyle={{ background: 'hsl(var(--background))', border: '1px solid hsl(var(--border))', borderRadius: 8 }} />
                        <Legend />
                        <Bar yAxisId="ratings" dataKey="ratings" name="Rating events" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                        <Line yAxisId="raters" dataKey="raters" name="Unique raters" stroke="#f59e0b" strokeWidth={2} dot={false} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </section>
            </div>
          )
        ) : null}
      </CardContent>
    </Card>
  )
}
