'use client';

import { Suspense, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useSearchParams } from 'next/navigation';
import { MainContent } from '@/components/layout/main-content';
import { PageBackLink } from '@/components/layout/page-nav';
import { FindingPanelSkeleton } from '@/components/loading/finding-panel-skeleton';
import { ListPaginationSkeleton } from '@/components/loading/list-pagination-skeleton';
import { Skeleton } from '@/components/ui/skeleton';
import { getFindingQuery, subscribeFindingQuery } from '@/lib/finding-query';
import { visibleSkeletonRows, type ListSkeletonLayout } from '@/lib/list-skeleton-layout';
import { readPageParam } from '@/lib/navigation-context';
import { readCachedFindingsLayout, readCachedScanProblemCount } from '@/lib/skeleton-cache';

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

export function ScanFindingsRowsSkeleton({
  rowCount,
  showPagination,
}: ListSkeletonLayout) {
  const rows = visibleSkeletonRows({ rowCount, showPagination });

  if (rowCount === 0) {
    return <Skeleton className="h-24 w-full rounded-xl" aria-hidden="true" />;
  }

  return (
    <article className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface" aria-hidden="true">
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

function ScanDetailBodySkeletonLayout({
  findingsLayout,
  filtersActive,
  problemCount,
}: {
  findingsLayout: ListSkeletonLayout;
  filtersActive: boolean;
  problemCount?: number;
}) {
  return (
    <div className="min-w-0 space-y-5" aria-busy="true">
      <p className="sr-only" aria-live="polite">
        Loading scan
      </p>
      <div aria-hidden="true" className="space-y-5">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Skeleton className="h-7 w-56 max-w-full" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            <Skeleton className="h-4 w-48" />
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <Skeleton className="h-8 w-full rounded-lg sm:w-36" />
            <Skeleton className="h-8 w-full rounded-lg sm:w-28" />
          </div>
        </header>

        <article className="rounded-xl border border-border bg-surface p-4">
          <div className="mb-3 flex items-end justify-between gap-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-10" />
          </div>
          <Skeleton className="h-2.5 w-full rounded-full" />
        </article>

        <section className="space-y-3">
          <Skeleton className="h-4 w-28" />
          <ScanFindingsListSkeleton
            rowCount={findingsLayout.rowCount}
            showPagination={findingsLayout.showPagination}
            filtersActive={filtersActive}
            problemCount={problemCount}
          />
        </section>
      </div>
    </div>
  );
}

function ScanDetailBodySkeletonFromSearch({
  scanId,
  problemCount,
}: {
  scanId?: string;
  problemCount?: number;
}) {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const page = readPageParam(searchParams.get('page'));
  const filtersActive = Boolean(searchParams.get('q')?.trim() || searchParams.get('severity'));
  const resolvedProblemCount =
    problemCount ?? (scanId ? readCachedScanProblemCount(queryClient, scanId) : undefined);
  const findingsLayout = scanId
    ? readCachedFindingsLayout(queryClient, {
        scanId,
        page,
        q: searchParams.get('q')?.trim() || undefined,
        severity: searchParams.get('severity') ?? undefined,
        problemCount: resolvedProblemCount,
        filtersActive,
      })
    : {};

  return (
    <ScanDetailBodySkeletonLayout
      findingsLayout={findingsLayout}
      filtersActive={filtersActive}
      problemCount={resolvedProblemCount}
    />
  );
}

export function ScanDetailBodySkeleton({
  scanId,
  problemCount,
}: {
  scanId?: string;
  problemCount?: number;
} = {}) {
  const queryClient = useQueryClient();
  const resolvedProblemCount =
    problemCount ?? (scanId ? readCachedScanProblemCount(queryClient, scanId) : undefined);
  const findingsLayout = scanId
    ? readCachedFindingsLayout(queryClient, {
        scanId,
        page: 1,
        problemCount: resolvedProblemCount,
      })
    : {};

  return (
    <Suspense
      fallback={
        <ScanDetailBodySkeletonLayout
          findingsLayout={findingsLayout}
          filtersActive={false}
          problemCount={resolvedProblemCount}
        />
      }
    >
      <ScanDetailBodySkeletonFromSearch scanId={scanId} problemCount={problemCount} />
    </Suspense>
  );
}

export function ScanDetailSkeletonView({
  scanId,
  findingOpen = false,
  findingId,
}: {
  scanId?: string;
  findingOpen?: boolean;
  findingId?: string | null;
}) {
  return (
    <MainContent className="max-w-4xl">
      {findingOpen ? null : <PageBackLink href="/" label="Back to Scans" />}
      <ScanDetailBodySkeleton scanId={scanId} />
      {findingOpen ? <FindingPanelSkeleton scanId={scanId} findingId={findingId} /> : null}
    </MainContent>
  );
}

function ScanDetailSkeletonFromRoute({
  scanId,
  findingOpen: findingOpenProp,
}: {
  scanId?: string;
  findingOpen?: boolean;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const findingId = useSyncExternalStore(
    subscribeFindingQuery,
    getFindingQuery,
    () => searchParams.get('finding'),
  );
  const resolvedScanId = scanId ?? pathname.match(/^\/scans\/([^/]+)$/)?.[1];
  const findingOpen = Boolean(findingOpenProp || findingId || searchParams.get('finding'));

  return (
    <ScanDetailSkeletonView
      scanId={resolvedScanId}
      findingOpen={findingOpen}
      findingId={findingId ?? searchParams.get('finding')}
    />
  );
}

export function ScanDetailSkeleton({
  scanId,
  findingOpen,
}: {
  scanId?: string;
  findingOpen?: boolean;
}) {
  return (
    <Suspense fallback={<ScanDetailSkeletonView scanId={scanId} findingOpen={findingOpen} />}>
      <ScanDetailSkeletonFromRoute scanId={scanId} findingOpen={findingOpen} />
    </Suspense>
  );
}
