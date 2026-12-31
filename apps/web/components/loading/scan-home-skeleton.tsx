import { MainContent } from '@/components/layout/main-content';
import { Skeleton } from '@/components/ui/skeleton';

function ScanHistoryRowSkeleton() {
  return (
    <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-3/4 max-w-sm" />
        <Skeleton className="h-3 w-40" />
      </div>
      <Skeleton className="h-5 w-20 rounded-full" />
    </div>
  );
}

export function ScanHomeSkeleton() {
  return (
    <MainContent className="max-w-3xl gap-8 py-8">
      <p className="sr-only" aria-live="polite">
        Loading scans
      </p>
      <section className="space-y-3 text-center sm:text-left" aria-hidden="true">
        <Skeleton className="mx-auto h-8 w-64 sm:mx-0" />
        <Skeleton className="mx-auto h-4 w-full max-w-md sm:mx-0" />
      </section>

      <div className="space-y-3" aria-hidden="true">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-11 w-full rounded-lg" />
        <div className="grid gap-3 sm:grid-cols-2 sm:items-stretch">
          <article className="flex h-full flex-col rounded-xl border border-border bg-surface p-4">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="mt-3 h-4 w-full" />
            <Skeleton className="mt-2 h-3 w-40" />
            <Skeleton className="mt-auto h-11 w-full rounded-lg" />
          </article>
          <article className="flex h-full flex-col rounded-xl border border-primary/30 bg-surface p-4">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="mt-3 h-4 w-full" />
            <Skeleton className="mt-2 h-3 w-48" />
            <Skeleton className="mt-auto h-11 w-full rounded-lg" />
          </article>
        </div>
        <Skeleton className="h-3 w-full max-w-xl" />
      </div>

      <section className="space-y-3" aria-hidden="true">
        <Skeleton className="h-4 w-28" />
        <article className="overflow-hidden rounded-xl border border-border bg-surface">
          <div className="divide-y divide-border">
            <ScanHistoryRowSkeleton />
            <ScanHistoryRowSkeleton />
            <ScanHistoryRowSkeleton />
          </div>
        </article>
      </section>
    </MainContent>
  );
}

export function ScanHistoryListSkeleton() {
  return (
    <article className="overflow-hidden rounded-xl border border-border bg-surface" aria-busy="true">
      <p className="sr-only">Loading previous scans</p>
      <div className="divide-y divide-border">
        <ScanHistoryRowSkeleton />
        <ScanHistoryRowSkeleton />
        <ScanHistoryRowSkeleton />
      </div>
    </article>
  );
}
