import { ListPaginationSkeleton } from '@/components/loading/list-pagination-skeleton';
import { Skeleton } from '@/components/ui/skeleton';
import { visibleSkeletonRows, type ListSkeletonLayout } from '@/lib/list-skeleton-layout';

export function ScanFindingsFilterSkeleton() {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center" aria-hidden="true">
      <Skeleton className="h-8 w-full rounded-lg sm:max-w-sm" />
      <Skeleton className="h-8 w-full rounded-lg sm:w-40" />
    </div>
  );
}

export function ScanFindingsSelectSkeleton() {
  return (
    <div className="w-full sm:w-40" aria-busy="true">
      <p className="sr-only">Loading severity filters</p>
      <Skeleton className="h-8 w-full rounded-lg" aria-hidden="true" />
    </div>
  );
}

export function ScanFindingsRowsSkeleton({ rowCount, showPagination }: ListSkeletonLayout) {
  const rows = visibleSkeletonRows({ rowCount, showPagination });

  if (rowCount === 0) {
    return <Skeleton className="h-24 w-full rounded-xl" aria-hidden="true" />;
  }

  return (
    <article
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface"
      aria-hidden="true"
    >
      <div className="divide-y divide-border">
        {Array.from({ length: rows }, (_, index) => (
          <div
            key={index}
            className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-2/3 max-w-md" />
              <Skeleton className="h-3 w-1/2 max-w-sm" />
            </div>
            <div className="flex items-center gap-2">
              <Skeleton className="h-5 w-28 rounded-full" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
          </div>
        ))}
      </div>
      {showPagination ? <ListPaginationSkeleton /> : null}
    </article>
  );
}

export function ScanFindingsListSkeleton({
  rowCount,
  showPagination,
  filtersActive = false,
  problemCount,
}: ListSkeletonLayout & {
  filtersActive?: boolean;
  problemCount?: number;
}) {
  if (!filtersActive && (rowCount === 0 || problemCount === 0)) {
    return (
      <div aria-busy="true">
        <p className="sr-only">Loading problems</p>
        <Skeleton className="h-24 w-full rounded-lg" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-3" aria-busy="true">
      <p className="sr-only">Loading problems</p>
      <ScanFindingsFilterSkeleton />
      <ScanFindingsRowsSkeleton rowCount={rowCount} showPagination={showPagination} />
    </div>
  );
}
