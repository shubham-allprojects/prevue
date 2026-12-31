import { Skeleton } from '@/components/ui/skeleton';

export function ListPaginationSkeleton() {
  return (
    <div
      className="flex flex-col gap-3 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
      aria-hidden="true"
    >
      <Skeleton className="h-4 w-40" />
      <div className="flex items-center justify-between gap-2 sm:justify-end">
        <Skeleton className="h-7 w-24 rounded-lg" />
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-7 w-20 rounded-lg" />
      </div>
    </div>
  );
}
