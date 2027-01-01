'use client';

import { Suspense } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useSearchParams } from 'next/navigation';
import { PageBreadcrumbs } from '@/components/layout/page-nav';
import { FindingDetailSkeleton } from '@/components/loading/finding-detail-skeleton';
import { Skeleton } from '@/components/ui/skeleton';
import { readKnownFindingLayout } from '@/lib/skeleton-cache';

function FindingPanelSkeletonView({
  scanId,
  findingId,
}: {
  scanId?: string;
  findingId?: string | null;
}) {
  const queryClient = useQueryClient();
  const layout = readKnownFindingLayout(queryClient, findingId ?? null);

  return (
    <>
      <div className="fixed inset-0 z-50 bg-overlay-subtle" aria-hidden="true" />
      <div
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-full flex-col overflow-hidden border-l border-border bg-popover text-sm shadow-lg sm:max-w-3xl"
        aria-busy="true"
      >
        <p className="sr-only" aria-live="polite">
          Loading problem details
        </p>
        <div className="relative border-b border-border px-4 py-3 pr-12">
          {scanId ? (
            <PageBreadcrumbs
              items={[
                { label: 'Scans', href: '/' },
                { label: 'Scan details', href: `/scans/${scanId}` },
                { label: 'Finding details' },
              ]}
            />
          ) : (
            <Skeleton className="h-4 w-40" aria-hidden="true" />
          )}
          <Skeleton className="absolute top-3 right-3 size-7 rounded-lg" aria-hidden="true" />
        </div>
        <div className="space-y-2 border-b border-border p-4 pr-12" aria-hidden="true">
          <Skeleton className="h-5 w-3/4 max-w-md" />
          <Skeleton className="h-4 w-full max-w-lg" />
        </div>
        <div className="min-h-0 flex-1 overflow-hidden p-4">
          <FindingDetailSkeleton
            evidenceCount={layout.evidenceCount}
            hasSuggestedFix={layout.hasSuggestedFix}
          />
        </div>
      </div>
    </>
  );
}

function FindingPanelSkeletonFromRoute({
  scanId,
  findingId,
}: {
  scanId?: string;
  findingId?: string | null;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const resolvedFindingId =
    findingId ??
    searchParams.get('finding') ??
    pathname.match(/^\/findings\/([^/]+)$/)?.[1] ??
    null;

  return <FindingPanelSkeletonView scanId={scanId} findingId={resolvedFindingId} />;
}

export function FindingPanelSkeleton({
  scanId,
  findingId,
}: {
  scanId?: string;
  findingId?: string | null;
}) {
  return (
    <Suspense fallback={<FindingPanelSkeletonView scanId={scanId} findingId={findingId} />}>
      <FindingPanelSkeletonFromRoute scanId={scanId} findingId={findingId} />
    </Suspense>
  );
}
