// Two-sided split bar, e.g. likes vs. dislikes or Funny vs. Not funny.
export default function LikeSplit({
  percent,
  positive,
  negative,
  positiveLabel,
  negativeLabel,
}: {
  percent: number | null
  positive: number | null
  negative: number | null
  positiveLabel: string
  negativeLabel: string
}) {
  if (percent === null) return <span className="text-muted-foreground">—</span>
  return (
    <div className="min-w-36 space-y-1">
      <div
        className="flex h-2 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`${percent.toFixed(1)}% ${positiveLabel}`}
      >
        <div
          className="bg-emerald-500 transition-all duration-500"
          style={{ width: `${percent}%` }}
        />
        <div
          className="bg-rose-500 transition-all duration-500"
          style={{ width: `${100 - percent}%` }}
        />
      </div>
      <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
        <span>
          {positive?.toLocaleString()} {positiveLabel} · {Math.round(percent)}%
        </span>
        <span>
          {negative?.toLocaleString()} {negativeLabel}
        </span>
      </div>
    </div>
  )
}
