'use client';

import { Suspense } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { MainContent } from '@/components/layout/main-content';
import { PageBackLink } from '@/components/layout/page-nav';
import { ListPaginationSkeleton } from '@/components/loading/list-pagination-skeleton';
import { Skeleton } from '@/components/ui/skeleton';
import { visibleSkeletonRows, type ListSkeletonLayout } from '@/lib/list-skeleton-layout';
import { readPageParam } from '@/lib/navigation-context';
import { readCachedRecycleBinLayout } from '@/lib/skeleton-cache';

function RecycleBinRowSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-3/4 max-w-sm" />
        <Skeleton className="h-3 w-full max-w-md" />
      </div>
      <Skeleton className="h-8 w-20 rounded-lg" />
    </div>
  );
}

function RecycleBinListSkeletonLayout({
  rowCount,
  showPagination,
}: ListSkeletonLayout) {
  const rows = visibleSkeletonRows({ rowCount, showPagination });

  if (rowCount === 0) {
    return (
      <div aria-busy="true" aria-label="Loading recycle bin">
        <p className="sr-only">Loading recycle bin</p>
        <Skeleton className="h-24 w-full rounded-lg" aria-hidden="true" />
      </div>
    );
  }

  return (
    <article
      className="overflow-hidden rounded-xl border border-border bg-surface"
      aria-busy="true"
      aria-label="Loading recycle bin"
    >
      <div className="divide-y divide-border" aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <RecycleBinRowSkeleton key={index} />
        ))}
      </div>
      {showPagination ? <ListPaginationSkeleton /> : null}
    </article>
  );
}

function RecycleBinListSkeletonFromCache() {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  return (
    <RecycleBinListSkeletonLayout
      {...readCachedRecycleBinLayout(queryClient, readPageParam(searchParams.get('page')))}
    />
  );
}

export function RecycleBinListSkeleton({
  rowCount,
  showPagination,
}: ListSkeletonLayout) {
  if (rowCount !== undefined || showPagination !== undefined) {
    return <RecycleBinListSkeletonLayout rowCount={rowCount} showPagination={showPagination} />;
  }

  return (
    <Suspense fallback={<RecycleBinListSkeletonLayout />}>
      <RecycleBinListSkeletonFromCache />
    </Suspense>
  );
}

export function RecycleBinSkeleton() {
  return (
    <MainContent className="max-w-3xl gap-6 py-8">
      <p className="sr-only" aria-live="polite">
        Loading recycle bin
      </p>
      <PageBackLink href="/" label="Back to Scans" />
      <section className="space-y-2" aria-hidden="true">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-full max-w-xl" />
        <Skeleton className="h-4 w-4/5 max-w-lg" />
      </section>
      <RecycleBinListSkeleton />
    </MainContent>
  );
}
