'use client';

import { Suspense, useEffect, useLayoutEffect } from 'react';
import { notFound, useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FindingRedirectSkeleton } from '@/components/loading/finding-redirect-skeleton';
import { MainContent } from '@/components/layout/main-content';
import { PageNav } from '@/components/layout/page-nav';
import { ScanDetailView } from '@/components/resources/scan-detail-view';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { ApiError, apiGet } from '@/lib/api';
import type { Finding } from '@/lib/api-types';
import { findingScanDetailsHref } from '@/lib/finding-query';
import { findingQueryKey, SETTLED_QUERY_STALE_MS } from '@/lib/query-keys';
import {
  prefetchFinding,
  prefetchFindingReviewPanel,
  prefetchScanWorkspace,
  readCachedFindingScanId,
} from '@/lib/scan-cache';

export default function FindingDetailPage() {
  return (
    <Suspense fallback={<FindingRedirectSkeleton />}>
      <FindingDetailPageContent />
    </Suspense>
  );
}

function FindingDetailPageContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const id = typeof params.id === 'string' ? params.id : '';
  const cachedScanId = id ? readCachedFindingScanId(queryClient, id) : undefined;

  const findingQuery = useQuery({
    queryKey: findingQueryKey(id),
    queryFn: ({ signal }) => apiGet<Finding>(`/findings/${id}`, { signal }),
    enabled: Boolean(id),
    staleTime: SETTLED_QUERY_STALE_MS,
  });
  const scanId = findingQuery.data?.scanId ?? cachedScanId;

  useEffect(() => {
    void prefetchFindingReviewPanel();
    if (id) {
      void prefetchFinding(queryClient, id);
    }
  }, [id, queryClient]);

  useLayoutEffect(() => {
    if (!id || !scanId || findingQuery.isError) {
      return;
    }

    const href = findingScanDetailsHref(
      scanId,
      id,
      typeof window === 'undefined' ? '' : window.location.search,
    );
    prefetchScanWorkspace(queryClient, scanId);
    void prefetchFinding(queryClient, id);
    void prefetchFindingReviewPanel();
    router.prefetch(href);
    router.replace(href);
  }, [findingQuery.isError, id, queryClient, router, scanId]);

  if (findingQuery.error instanceof ApiError && findingQuery.error.status === 404) {
    notFound();
  }

  if (findingQuery.isError) {
    return (
      <MainContent className="max-w-4xl">
        <PageNav
          items={[
            { label: 'Scans', href: '/' },
            { label: 'Finding details' },
          ]}
        />
        <ErrorState
          title="Unable to load problem"
          description={
            findingQuery.error instanceof Error ? findingQuery.error.message : 'The API request failed.'
          }
          action={
            <Button type="button" variant="outline" onClick={() => void findingQuery.refetch()}>
              Retry
            </Button>
          }
        />
      </MainContent>
    );
  }

  if (scanId) {
    return <ScanDetailView scanId={scanId} initialFindingId={id} />;
  }

  return <FindingRedirectSkeleton />;
}
