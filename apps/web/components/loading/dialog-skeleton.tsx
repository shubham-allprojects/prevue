import { Skeleton } from '@/components/ui/skeleton';

export function DialogSkeleton({
  label,
  wide = false,
}: {
  label: string;
  wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50" aria-busy="true">
      <p className="sr-only" aria-live="polite">
        {label}
      </p>
      <div className="absolute inset-0 bg-black/20" aria-hidden="true" />
      <div
        className={
          wide
            ? 'absolute top-1/2 left-1/2 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-4 shadow-md'
            : 'absolute top-1/2 left-1/2 w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-4 shadow-md'
        }
        aria-hidden="true"
      >
        <Skeleton className="h-5 w-48" />
        <Skeleton className="mt-3 h-4 w-full" />
        <Skeleton className="mt-2 h-4 w-5/6" />
        <Skeleton className="mt-2 h-4 w-2/3" />
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Skeleton className="h-8 w-full rounded-lg sm:w-24" />
          <Skeleton className="h-8 w-full rounded-lg sm:w-40" />
        </div>
      </div>
    </div>
  );
}
