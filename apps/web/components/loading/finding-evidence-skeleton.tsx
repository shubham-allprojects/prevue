import { Skeleton } from '@/components/ui/skeleton';

export function FindingEvidenceSkeleton({ itemCount }: { itemCount?: number }) {
  const thumbs = itemCount === undefined ? 1 : Math.max(1, itemCount);

  return (
    <div className="grid min-w-0 gap-3" aria-busy="true">
      <p className="sr-only">Loading evidence</p>
      <article
        className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-xs"
        aria-hidden="true"
      >
        <div className="flex gap-3 overflow-hidden px-4 py-3">
          {Array.from({ length: thumbs }, (_, index) => (
            <div key={index} className="w-40 shrink-0 rounded-lg border border-border p-2">
              <Skeleton className="h-20 w-full rounded-md" />
              <Skeleton className="mt-2 h-3 w-20" />
              <Skeleton className="mt-1 h-3 w-12" />
            </div>
          ))}
        </div>
        <div className="relative min-h-88 border-t border-border bg-background">
          <div className="flex min-h-88 items-center justify-center px-14 py-12">
            <Skeleton className="h-48 w-full max-w-md rounded-lg" />
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-12" />
          </div>
        </div>
      </article>
      <div className="min-w-0 space-y-3" aria-hidden="true">
        <article className="rounded-xl border border-border bg-surface p-4 shadow-xs">
          <Skeleton className="mb-3 h-4 w-28" />
          <div className="space-y-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </article>
        <article className="rounded-xl border border-border bg-surface p-4 shadow-xs">
          <Skeleton className="mb-3 h-4 w-16" />
          <Skeleton className="h-8 w-full rounded-lg" />
          <Skeleton className="mt-2 h-8 w-full rounded-lg" />
        </article>
      </div>
    </div>
  );
}
