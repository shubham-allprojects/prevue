import { MainContent } from '@/components/layout/main-content';
import { PageNav, recycleBinNavItems } from '@/components/layout/page-nav';
import { Skeleton } from '@/components/ui/skeleton';

function RecycleBinRowSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-3/4 max-w-sm" />
        <Skeleton className="h-3 w-full max-w-md" />
      </div>
      <Skeleton className="h-8 w-20 rounded-lg" />
    </div>
  );
}

export function RecycleBinListSkeleton() {
  return (
    <article
      className="overflow-hidden rounded-xl border border-border bg-surface"
      aria-busy="true"
      aria-label="Loading recycle bin"
    >
      <div className="divide-y divide-border" aria-hidden="true">
        <RecycleBinRowSkeleton />
        <RecycleBinRowSkeleton />
        <RecycleBinRowSkeleton />
      </div>
    </article>
  );
}

export function RecycleBinSkeleton() {
  return (
    <MainContent className="max-w-3xl gap-6 py-8">
      <p className="sr-only" aria-live="polite">
        Loading recycle bin
      </p>
      <PageNav items={recycleBinNavItems} />
      <section className="space-y-2" aria-hidden="true">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-full max-w-xl" />
        <Skeleton className="h-4 w-4/5 max-w-lg" />
      </section>
      <RecycleBinListSkeleton />
    </MainContent>
  );
}
