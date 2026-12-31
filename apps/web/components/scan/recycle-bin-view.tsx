'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MainContent } from '@/components/layout/main-content';
import { PageBackLink, PageNav, recycleBinNavItems } from '@/components/layout/page-nav';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { ListPagination } from '@/components/ui/list-pagination';
import { Spinner } from '@/components/ui/spinner';
import { RecycleBinListSkeleton } from '@/components/loading/recycle-bin-skeleton';
import { apiGet, apiSend } from '@/lib/api';
import type { PaginatedResult, RecycledScanSummary, ScanSummary } from '@/lib/api-types';
import { formatDateTime } from '@/lib/format';
import { readPageParam, recycleBinHref, rememberRecycleBinHref } from '@/lib/navigation-context';
import { readCachedRecycleBinLayout } from '@/lib/skeleton-cache';
import { invalidateScanWorkspace, recycleBinListQueryKey } from '@/lib/query-keys';
import { useIsClient } from '@/lib/use-is-client';

function isRestorable(scan: RecycledScanSummary): boolean {
  if (scan.restorable === false) {
    return false;
  }
  return new Date(scan.purgeAfter).getTime() > Date.now();
}

export function RecycleBinView() {
  return (
    <MainContent className="max-w-3xl gap-6 py-8">
      <Suspense fallback={<PageBackLink href="/" label="Back to Scans" />}>
        <PageNav items={recycleBinNavItems} />
      </Suspense>
      <section className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Recycle Bin</h1>
        <p className="text-sm text-muted-foreground">
          Scans moved out of history stay here for 7 days. Restore a scan before it expires to keep
          its findings, reports, and evidence.
        </p>
      </section>
      <Suspense fallback={<RecycleBinListSkeleton />}>
        <RecycleBinList />
      </Suspense>
    </MainContent>
  );
}

function RecycleBinList() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const page = readPageParam(searchParams.get('page'));
  const datesReady = useIsClient();
  const recycleBinQuery = useQuery({
    queryKey: recycleBinListQueryKey(page),
    queryFn: ({ signal }) =>
      apiGet<PaginatedResult<RecycledScanSummary>>(`/scans/recycle-bin?page=${page}&limit=10`, {
        signal,
      }),
    placeholderData: keepPreviousData,
    refetchInterval: 5000,
  });
  const restoreMutation = useMutation({
    mutationFn: (scanId: string) => apiSend<ScanSummary>(`/scans/${scanId}/restore`, 'POST'),
    onSuccess: async (scan) => {
      await invalidateScanWorkspace(queryClient, scan.id);
    },
  });

  const recycledScans = recycleBinQuery.data?.items ?? [];
  const recycledTotal = recycleBinQuery.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(recycledTotal / 10));

  useEffect(() => {
    rememberRecycleBinHref(recycleBinHref(page));
  }, [page]);

  useEffect(() => {
    if (recycleBinQuery.isSuccess && page > pageCount) {
      router.replace(recycleBinHref(pageCount));
    }
  }, [page, pageCount, recycleBinQuery.isSuccess, router]);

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

      {recycleBinQuery.isPending && !recycleBinQuery.data ? (
        <RecycleBinListSkeleton {...readCachedRecycleBinLayout(queryClient, page)} />
      ) : null}

      {recycleBinQuery.isError ? (
        <ErrorState
          title="Unable to load recycle bin"
          description={
            recycleBinQuery.error instanceof Error
              ? recycleBinQuery.error.message
              : 'The API request failed.'
          }
          action={
            <Button type="button" variant="outline" onClick={() => void recycleBinQuery.refetch()}>
              Retry
            </Button>
          }
        />
      ) : null}

      {recycleBinQuery.data && recycledTotal === 0 && !recycleBinQuery.isError ? (
        <EmptyState
          title="Recycle Bin is empty"
          description="Deleted scans will appear here until they expire."
        />
      ) : null}

      {restoreMutation.isError ? (
        <ErrorState
          title="Unable to restore scan"
          description={
            restoreMutation.error instanceof Error
              ? restoreMutation.error.message
              : 'The scan could not be restored.'
          }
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

      {recycledScans.length > 0 ? (
        <article
          className="overflow-hidden rounded-xl border border-border bg-surface"
          aria-busy={recycleBinQuery.isFetching || undefined}
        >
          <ul className="divide-y divide-border">
            {recycledScans.map((scan) => {
              const url = scan.applicationUrl ?? 'Scanned application';
              const restorable = isRestorable(scan);
              return (
                <li
                  key={scan.id}
                  className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium" title={url}>
                      {url}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {datesReady
                        ? formatDateTime(scan.finishedAt ?? scan.startedAt ?? scan.createdAt)
                        : '—'}
                      {datesReady ? ` · Removed ${formatDateTime(scan.deletedAt)}` : ''}
                      {datesReady ? ` · Expires ${formatDateTime(scan.purgeAfter)}` : ''}
                    </p>
                    {!restorable ? (
                      <p className="mt-1 text-sm text-muted-foreground">
                        This scan has expired and can no longer be restored.
                      </p>
                    ) : null}
                  </div>
                  {restorable ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={restoreMutation.isPending}
                      onClick={() => restoreMutation.mutate(scan.id)}
                    >
                      {restoreMutation.isPending && restoreMutation.variables === scan.id ? (
                        <Spinner />
                      ) : null}
                      {restoreMutation.isPending && restoreMutation.variables === scan.id
                        ? 'Restoring…'
                        : 'Restore'}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <ListPagination
            page={page}
            pageCount={pageCount}
            rangeStart={recycledTotal === 0 ? 0 : (page - 1) * 10 + 1}
            rangeEnd={(page - 1) * 10 + recycledScans.length}
            total={recycledTotal}
            noun="recycled scans"
            onPageChange={setPage}
          />
        </article>
      ) : null}
    </>
  );
}
