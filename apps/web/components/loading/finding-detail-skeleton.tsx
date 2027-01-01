import { FindingEvidenceSkeleton } from '@/components/loading/finding-evidence-skeleton';
import { Skeleton } from '@/components/ui/skeleton';
import type { KnownFindingLayout } from '@/lib/skeleton-cache';

function EvidenceAreaSkeleton({ evidenceCount }: { evidenceCount?: number }) {
  if (evidenceCount === undefined) {
    return <Skeleton className="h-24 w-full rounded-xl" aria-hidden="true" />;
  }
  if (evidenceCount === 0) {
    return <Skeleton className="h-24 w-full rounded-lg" aria-hidden="true" />;
  }
  return <FindingEvidenceSkeleton itemCount={evidenceCount} />;
}

export function FindingDetailSkeleton({ evidenceCount, hasSuggestedFix }: KnownFindingLayout) {
  return (
    <div className="space-y-4" aria-busy="true">
      <p className="sr-only">Loading problem details</p>
      <div className="flex flex-wrap items-center gap-2" aria-hidden="true">
        <Skeleton className="h-5 w-16 rounded-full" />
        <Skeleton className="h-5 w-32 rounded-full" />
      </div>
      <Skeleton className="h-4 w-3/4 max-w-lg" aria-hidden="true" />

      <section className="space-y-2" aria-hidden="true">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </section>

      <section className="space-y-2" aria-hidden="true">
        <Skeleton className="h-4 w-36" />
        <div className="space-y-2">
          <div className="flex gap-2">
            <Skeleton className="size-5 shrink-0 rounded-full" />
            <Skeleton className="h-4 w-full" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="size-5 shrink-0 rounded-full" />
            <Skeleton className="h-4 w-5/6" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="size-5 shrink-0 rounded-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2" aria-hidden="true">
        <article className="rounded-xl border border-border p-3">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="mt-3 h-4 w-full" />
          <Skeleton className="mt-2 h-4 w-4/5" />
        </article>
        <article className="rounded-xl border border-border p-3">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="mt-3 h-4 w-full" />
          <Skeleton className="mt-2 h-4 w-3/4" />
        </article>
      </section>

      {hasSuggestedFix ? (
        <section className="space-y-2" aria-hidden="true">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
        </section>
      ) : null}

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3" aria-hidden="true">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-7 w-28 rounded-lg" />
        </div>
        <EvidenceAreaSkeleton evidenceCount={evidenceCount} />
      </section>
    </div>
  );
}
