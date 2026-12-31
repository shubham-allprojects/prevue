'use client';

import { useSyncExternalStore } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { MainContent } from '@/components/layout/main-content';
import { PageNav, scanPageNavItems } from '@/components/layout/page-nav';
import { FindingDetailSkeleton } from '@/components/loading/finding-detail-skeleton';
import { Skeleton } from '@/components/ui/skeleton';
import { getFindingQuery, subscribeFindingQuery } from '@/lib/finding-query';

export function ScanFindingsFilterSkeleton() {
  return (
    <div className="flex flex-col gap-3 sm:flex-row" aria-hidden="true">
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

function ScanFindingsPaginationSkeleton() {
  return (
    <div className="flex flex-col gap-3 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <Skeleton className="h-4 w-40" />
      <div className="flex items-center justify-between gap-2 sm:justify-end">
        <Skeleton className="h-7 w-24 rounded-lg" />
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-7 w-20 rounded-lg" />
      </div>
    </div>
  );
}

export function ScanFindingsRowsSkeleton() {
  return (
    <article className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface" aria-hidden="true">
      <div className="divide-y divide-border">
        {Array.from({ length: 4 }, (_, index) => (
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
      <ScanFindingsPaginationSkeleton />
    </article>
  );
}

export function ScanFindingsListSkeleton() {
  return (
    <div className="min-w-0 space-y-3" aria-busy="true">
      <p className="sr-only">Loading problems</p>
      <ScanFindingsFilterSkeleton />
      <ScanFindingsRowsSkeleton />
    </div>
  );
}

export function ScanDetailBodySkeleton() {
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
            <div className="space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-20" />
            </div>
            <Skeleton className="h-4 w-10" />
          </div>
          <Skeleton className="h-2.5 w-full rounded-full" />
        </article>

        <section className="space-y-3">
          <Skeleton className="h-4 w-28" />
          <ScanFindingsListSkeleton />
        </section>
      </div>
    </div>
  );
}

export function ScanDetailSkeleton({ scanId }: { scanId?: string }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const findingId = useSyncExternalStore(
    subscribeFindingQuery,
    getFindingQuery,
    () => searchParams.get('finding'),
  );
  const resolvedScanId = scanId ?? pathname.match(/^\/scans\/([^/]+)$/)?.[1];
  const findingOpen = Boolean((findingId ?? searchParams.get('finding')) && resolvedScanId);

  return (
    <MainContent className="max-w-4xl">
      {findingOpen && resolvedScanId ? (
        <PageNav items={scanPageNavItems({ scanId: resolvedScanId, findingOpen: true })} />
      ) : (
        <PageNav
          items={
            resolvedScanId
              ? scanPageNavItems({ scanId: resolvedScanId })
              : [
                  { label: 'Scans', href: '/' },
                  { label: 'Scan details' },
                ]
          }
        />
      )}
      <ScanDetailBodySkeleton />
      {findingOpen ? <FindingDetailSkeleton /> : null}
    </MainContent>
  );
}
