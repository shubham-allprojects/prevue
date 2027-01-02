'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { RecycleBinList } from '@/components/scans/recycle-bin-list';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { RecycleBinListSkeleton } from '@/components/loading/recycle-bin-skeleton';
import { errorMessage } from '@/lib/api';
import { readPageParam, recycleBinHref } from '@/lib/navigation-context';
import { readCachedRecycleBinLayout } from '@/lib/skeleton-cache';
import { useIsClient } from '@/lib/use-is-client';
import { useRecycleBin } from '@/lib/use-recycle-bin';

export function RecycleBinView() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const page = readPageParam(searchParams.get('page'));
  const { recycleBinQuery, restoreMutation, recycledScans, recycledTotal, pageCount, rowsStart } =
    useRecycleBin(page);
  const isClient = useIsClient();

  function setPage(nextPage: number) {
    router.push(recycleBinHref(nextPage));
  }

  return (
    <>
      {recycleBinQuery.isFetching && recycleBinQuery.data ? (
        <p className="sr-only" aria-live="polite">
          Updating recycle bin
        </p>
      ) : null}

      {!isClient || (recycleBinQuery.isPending && !recycleBinQuery.data) ? (
        <RecycleBinListSkeleton {...readCachedRecycleBinLayout(queryClient, page)} />
      ) : null}

      {recycledTotal > 0 && recycledScans.length === 0 && !recycleBinQuery.isError ? (
        <RecycleBinListSkeleton />
      ) : null}

      {isClient && recycleBinQuery.isError ? (
        <ErrorState
          title="Unable to load recycle bin"
          description={errorMessage(recycleBinQuery.error)}
          action={
            <Button type="button" variant="outline" onClick={() => void recycleBinQuery.refetch()}>
              Retry
            </Button>
          }
        />
      ) : null}

      {isClient && recycleBinQuery.data && recycledTotal === 0 && !recycleBinQuery.isError ? (
        <EmptyState
          title="Recycle Bin is empty"
          description="Deleted scans will appear here until they expire."
        />
      ) : null}

      {restoreMutation.isError ? (
        <ErrorState
          title="Unable to restore scan"
          description={errorMessage(restoreMutation.error, 'The scan could not be restored.')}
          action={
            restoreMutation.variables ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => restoreMutation.mutate(restoreMutation.variables)}
              >
                Retry
              </Button>
            ) : null
          }
        />
      ) : null}

      {isClient && recycledScans.length > 0 ? (
        <RecycleBinList
          scans={recycledScans}
          total={recycledTotal}
          page={page}
          pageCount={pageCount}
          rowsStart={rowsStart}
          updating={recycleBinQuery.isFetching}
          restorePending={restoreMutation.isPending}
          restoringScanId={restoreMutation.variables}
          onRestore={(scanId) => restoreMutation.mutate(scanId)}
          onPageChange={setPage}
        />
      ) : null}
    </>
  );
}
