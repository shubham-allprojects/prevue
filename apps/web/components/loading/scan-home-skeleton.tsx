'use client';

import { Suspense } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { MainContent } from '@/components/layout/main-content';
import { ListPaginationSkeleton } from '@/components/loading/list-pagination-skeleton';
import { Skeleton } from '@/components/ui/skeleton';
import { visibleSkeletonRows, type ListSkeletonLayout } from '@/lib/list-skeleton-layout';
import { readPageParam } from '@/lib/navigation-context';
import { readCachedScansListLayout } from '@/lib/skeleton-cache';

function ScanHistoryRowSkeleton() {
  return (
    <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-3/4 max-w-sm" />
        <Skeleton className="h-3 w-40" />
      </div>
      <div className="flex items-center gap-2">
        <Skeleton className="h-5 w-20 rounded-full" />
      </div>
    </div>
  );
}

function ScanHistoryRows({ rowCount }: { rowCount: number }) {
  return (
    <>
      {Array.from({ length: rowCount }, (_, index) => (
        <ScanHistoryRowSkeleton key={index} />
      ))}
    </>
  );
}

export function ScanHomeSkeleton() {
  return (
    <MainContent className="max-w-3xl gap-8 py-8">
      <p className="sr-only" aria-live="polite">
        Loading scans
      </p>
      <section className="space-y-3 text-center sm:text-left" aria-hidden="true">
        <Skeleton className="mx-auto h-8 w-64 sm:mx-0" />
        <Skeleton className="mx-auto h-4 w-full max-w-md sm:mx-0" />
      </section>

      <div className="space-y-3" aria-hidden="true">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-11 w-full rounded-lg" />
        <div className="grid gap-3 sm:grid-cols-2 sm:items-stretch">
          <article className="flex h-full flex-col rounded-xl border border-border bg-surface p-4">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="mt-2 h-4 w-full" />
            <Skeleton className="mt-2 h-4 w-5/6" />
            <Skeleton className="mt-2 h-3 w-40" />
            <div className="mt-auto pt-4">
              <Skeleton className="h-11 w-full rounded-lg" />
            </div>
          </article>
          <article className="flex h-full flex-col rounded-xl border border-primary/30 bg-surface p-4">
            <div className="flex items-center gap-2">
              <Skeleton className="size-4 rounded-sm" />
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-5 w-8 rounded-full" />
            </div>
            <Skeleton className="mt-2 h-4 w-full" />
            <Skeleton className="mt-2 h-4 w-full" />
            <Skeleton className="mt-2 h-3 w-full" />
            <Skeleton className="mt-2 h-3 w-4/5" />
            <div className="mt-auto pt-4">
              <Skeleton className="h-11 w-full rounded-lg" />
            </div>
          </article>
        </div>
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-4/5 max-w-xl" />
      </div>

      <section className="space-y-3" aria-hidden="true">
        <Skeleton className="h-4 w-28" />
        <ScanHistoryListSkeleton />
      </section>
    </MainContent>
  );
}

function ScanHistoryListSkeletonLayout({ rowCount, showPagination }: ListSkeletonLayout) {
  const rows = visibleSkeletonRows({ rowCount, showPagination });

  if (rowCount === 0) {
    return (
      <div aria-busy="true">
        <p className="sr-only">Loading previous scans</p>
        <Skeleton className="h-16 w-full rounded-xl" aria-hidden="true" />
      </div>
    );
  }

  return (
    <article
      className="overflow-hidden rounded-xl border border-border bg-surface"
      aria-busy="true"
    >
      <p className="sr-only">Loading previous scans</p>
      <div className="divide-y divide-border" aria-hidden="true">
        <ScanHistoryRows rowCount={rows} />
      </div>
      {showPagination ? <ListPaginationSkeleton /> : null}
    </article>
  );
}

function ScanHistoryListSkeletonFromCache() {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  return (
    <ScanHistoryListSkeletonLayout
      {...readCachedScansListLayout(queryClient, readPageParam(searchParams.get('page')))}
    />
  );
}

export function ScanHistoryListSkeleton({ rowCount, showPagination }: ListSkeletonLayout) {
  if (rowCount !== undefined || showPagination !== undefined) {
    return <ScanHistoryListSkeletonLayout rowCount={rowCount} showPagination={showPagination} />;
  }

  return (
    <Suspense fallback={<ScanHistoryListSkeletonLayout />}>
      <ScanHistoryListSkeletonFromCache />
    </Suspense>
  );
}
