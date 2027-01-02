'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ScanHistoryListSkeleton } from '@/components/loading/scan-home-skeleton';
import { ScanHistoryList } from '@/components/scans/scan-history-list';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { ListPagination } from '@/components/ui/list-pagination';
import { LIST_PAGE_SIZE } from '@/lib/list-page-size';
import { errorMessage } from '@/lib/api';
import { readPageParam, scansListHref } from '@/lib/navigation-context';
import { readCachedScansListLayout } from '@/lib/skeleton-cache';
import { useIsClient } from '@/lib/use-is-client';
import { useScanHistory } from '@/lib/use-scan-history';

export function ScanPreviousScans() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const page = readPageParam(searchParams.get('page'));
  const { scansQuery, scans, totalScans, pageCount } = useScanHistory(page);
  const displayedPage = scansQuery.data?.page ?? page;
  const isClient = useIsClient();

  function setPage(nextPage: number) {
    router.push(scansListHref(nextPage));
  }

  const historyPending = !isClient || (scansQuery.isPending && !scansQuery.data);
  const historyError = scansQuery.isError;

  return (
    <section className="space-y-3" aria-busy={scansQuery.isFetching || undefined}>
      <h2 className="text-sm font-medium">Previous scans</h2>
      {scansQuery.isFetching && scansQuery.data ? (
        <p className="sr-only" aria-live="polite">
          Updating previous scans
        </p>
      ) : null}
      {historyPending ? (
        <ScanHistoryListSkeleton {...readCachedScansListLayout(queryClient, page)} />
      ) : null}
      {isClient && historyError ? (
        <ErrorState
          title="Unable to load previous scans"
          description={errorMessage(scansQuery.error)}
          action={
            <Button type="button" variant="outline" onClick={() => void scansQuery.refetch()}>
              Retry
            </Button>
          }
        />
      ) : null}
      {isClient &&
      !historyPending &&
      !historyError &&
      (scansQuery.data?.total ?? 0) === 0 &&
      scansQuery.data ? (
        <p className="rounded-xl border border-border bg-surface px-4 py-6 text-sm text-muted-foreground">
          No scans yet. Enter a URL above to start.
        </p>
      ) : null}
      {scans.length > 0 && !historyPending ? (
        <article
          className="overflow-hidden rounded-xl border border-border bg-surface"
          aria-busy={scansQuery.isFetching || undefined}
        >
          <ScanHistoryList scans={scans} />
          <ListPagination
            page={displayedPage}
            pageCount={pageCount}
            rangeStart={totalScans === 0 ? 0 : (displayedPage - 1) * LIST_PAGE_SIZE + 1}
            rangeEnd={(displayedPage - 1) * LIST_PAGE_SIZE + scans.length}
            total={totalScans}
            noun="scans"
            onPageChange={setPage}
          />
        </article>
      ) : null}
    </section>
  );
}
