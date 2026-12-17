export default function Loading() {
  return (
    <div className="space-y-4" data-testid="route-loading" aria-busy="true" aria-label="Loading">
      <div className="h-8 w-48 animate-pulse rounded-lg bg-surface-muted/80" />
      <div className="h-4 w-72 animate-pulse rounded bg-surface-muted/60" />
      <div className="space-y-3 pt-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-2xl bg-surface-muted/70" />
        ))}
      </div>
    </div>
  )
}
