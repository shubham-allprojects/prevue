'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ScanFindingsFilters } from '@/components/scans/scan-findings-filters';
import { ScanFindingsList } from '@/components/scans/scan-findings-list';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { ListPagination } from '@/components/ui/list-pagination';
import { LIST_PAGE_SIZE } from '@/lib/list-page-size';
import {
  ScanFindingsListSkeleton,
  ScanFindingsRowsSkeleton,
} from '@/components/loading/scan-detail-skeleton';
import { errorMessage } from '@/lib/api';
import { findingSeverityLabel } from '@/lib/finding-display';
import { severityQueryValue } from '@/lib/finding-list-query';
import { readCachedFindingsLayout } from '@/lib/skeleton-cache';
import { useFindingFilters } from '@/lib/use-finding-filters';
import { useScanFindings } from '@/lib/use-scan-findings';
import { useIsClient } from '@/lib/use-is-client';
import { useSearchShortcut } from '@/lib/use-search-shortcut';

export function ScanFindingsTab({
  scanId,
  scanActive,
  problemCount,
  onOpenFinding,
}: {
  scanId: string;
  scanActive: boolean;
  problemCount: number;
  onOpenFinding: (findingId: string) => void;
}) {
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const filters = useFindingFilters();
  const { search, severityFilter, page, writeFindingListQuery, clearAllFilters } = filters;
  const severity = severityQueryValue(severityFilter);
  useSearchShortcut(searchInputRef);
  const { findingsQuery, filterOptionsQuery } = useScanFindings({
    scanId,
    scanActive,
    problemCount,
    search,
    severity,
    page,
  });

  const isClient = useIsClient();
  const findings = findingsQuery.data?.items ?? [];
  const total = findingsQuery.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / LIST_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const displayedPage = findingsQuery.data?.page ?? currentPage;
  const rangeStart = total === 0 ? 0 : (displayedPage - 1) * LIST_PAGE_SIZE + 1;
  const rangeEnd = (displayedPage - 1) * LIST_PAGE_SIZE + findings.length;
  const filtersActive = search.trim().length > 0 || severityFilter !== 'All Severity';
  const resultSummary = `Showing ${findings.length} of ${total} problems`;
  const severityOptions = [
    'All Severity',
    ...(filterOptionsQuery.data?.severities.map((value) => findingSeverityLabel(value)) ?? []),
  ];
  if (severityFilter !== 'All Severity' && !severityOptions.includes(severityFilter)) {
    severityOptions.push(severityFilter);
  }

  useEffect(() => {
    if (findingsQuery.isSuccess && !findingsQuery.isPlaceholderData && page > pageCount) {
      writeFindingListQuery({ page: pageCount }, 'replace');
    }
  }, [
    findingsQuery.isPlaceholderData,
    findingsQuery.isSuccess,
    page,
    pageCount,
    writeFindingListQuery,
  ]);

  if (!isClient || (findingsQuery.isPending && !findingsQuery.data)) {
    const findingsLayout = readCachedFindingsLayout(queryClient, {
      scanId,
      page,
      q: search.trim() || undefined,
      severity,
      problemCount,
      filtersActive,
    });
    return (
      <ScanFindingsListSkeleton
        rowCount={findingsLayout.rowCount}
        showPagination={findingsLayout.showPagination}
        filtersActive={filtersActive}
        problemCount={filtersActive ? undefined : problemCount}
      />
    );
  }

  if (findingsQuery.isError && !findingsQuery.data) {
    return (
      <ErrorState
        title="Unable to load problems"
        description={errorMessage(findingsQuery.error)}
        action={
          <Button type="button" variant="outline" onClick={() => void findingsQuery.refetch()}>
            Retry
          </Button>
        }
      />
    );
  }

  if (!filtersActive && problemCount === 0 && total === 0) {
    return (
      <EmptyState title="No problems found" description="This scan did not record any problems." />
    );
  }

  return (
    <div className="min-w-0 space-y-3" aria-busy={findingsQuery.isFetching || undefined}>
      {findingsQuery.isFetching && findingsQuery.data ? (
        <p className="sr-only" aria-live="polite">
          Updating problems
        </p>
      ) : null}
      {findingsQuery.isError && findingsQuery.data ? (
        <ErrorState
          title="Unable to update problems"
          description={errorMessage(findingsQuery.error)}
          action={
            <Button type="button" variant="outline" onClick={() => void findingsQuery.refetch()}>
              Retry
            </Button>
          }
        />
      ) : null}
      <ScanFindingsFilters
        filters={filters}
        filtersActive={filtersActive}
        searchInputRef={searchInputRef}
        severityOptions={severityOptions}
        optionsPending={filterOptionsQuery.isPending && !filterOptionsQuery.data}
        optionsFailed={filterOptionsQuery.isError && !filterOptionsQuery.data}
        onRetryOptions={() => void filterOptionsQuery.refetch()}
      />

      {findingsQuery.isFetching && !findingsQuery.data ? (
        <ScanFindingsRowsSkeleton
          {...readCachedFindingsLayout(queryClient, {
            scanId,
            page,
            q: search.trim() || undefined,
            severity,
            problemCount,
            filtersActive,
          })}
        />
      ) : (
        <article
          className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface"
          aria-busy={findingsQuery.isFetching || undefined}
        >
          {total === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No matching problems"
                description="No problems match the current search or filters."
                action={
                  filtersActive ? (
                    <Button type="button" variant="outline" size="sm" onClick={clearAllFilters}>
                      Clear All
                    </Button>
                  ) : null
                }
              />
            </div>
          ) : (
            <>
              <ScanFindingsList scanId={scanId} findings={findings} onOpenFinding={onOpenFinding} />
              <ListPagination
                page={displayedPage}
                pageCount={pageCount}
                rangeStart={rangeStart}
                rangeEnd={rangeEnd}
                total={total}
                noun="problems"
                summary={resultSummary}
                onPageChange={(nextPage) => writeFindingListQuery({ page: nextPage }, 'push')}
              />
            </>
          )}
        </article>
      )}
    </div>
  );
}
