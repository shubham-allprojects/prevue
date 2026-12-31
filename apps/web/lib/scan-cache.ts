import type { QueryClient } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import type { Finding, PaginatedResult, PaginatedScans, ScanSummary } from '@/lib/api-types';
import { isActiveScan } from '@/lib/scan-status';
import {
  findingQueryKey,
  scanFindingsQueryKey,
  scanStatusQueryKey,
  SETTLED_QUERY_STALE_MS,
} from '@/lib/query-keys';

function isPaginatedScans(value: unknown): value is PaginatedScans {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'items' in value &&
      'hasActiveScan' in value &&
      Array.isArray((value as PaginatedScans).items),
  );
}

export function readCachedScanSummary(queryClient: QueryClient, scanId: string): ScanSummary | undefined {
  const cached = queryClient.getQueryData<ScanSummary>(scanStatusQueryKey(scanId));
  if (cached) {
    return cached;
  }

  const lists = queryClient.getQueriesData<PaginatedScans>({ queryKey: ['scans'] });
  for (const [, data] of lists) {
    if (!isPaginatedScans(data)) {
      continue;
    }
    const match = data.items.find((scan) => scan.id === scanId);
    if (match) {
      return match;
    }
  }

  return undefined;
}

function isFinding(value: unknown): value is Finding {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'id' in value &&
      'scanId' in value &&
      typeof (value as Finding).id === 'string' &&
      typeof (value as Finding).scanId === 'string',
  );
}

function isFindingList(value: unknown): value is Finding[] | PaginatedResult<Finding> {
  if (Array.isArray(value)) {
    return value.every((item) => isFinding(item));
  }
  return Boolean(
    value &&
      typeof value === 'object' &&
      'items' in value &&
      Array.isArray((value as PaginatedResult<Finding>).items),
  );
}

function findingsFromCacheValue(value: unknown): Finding[] {
  if (!isFindingList(value)) {
    return [];
  }
  return Array.isArray(value) ? value : value.items.filter((item) => isFinding(item));
}

export function readCachedFinding(queryClient: QueryClient, findingId: string): Finding | undefined {
  const cached = queryClient.getQueryData<Finding>(findingQueryKey(findingId));
  if (cached) {
    return cached;
  }

  const lists = queryClient.getQueriesData({ queryKey: ['findings'] });
  for (const [, data] of lists) {
    const match = findingsFromCacheValue(data).find((finding) => finding.id === findingId);
    if (match) {
      return match;
    }
  }

  return undefined;
}

export function readCachedFindingScanId(queryClient: QueryClient, findingId: string): string | undefined {
  return readCachedFinding(queryClient, findingId)?.scanId;
}

export function prefetchFinding(queryClient: QueryClient, findingId: string) {
  return queryClient.prefetchQuery({
    queryKey: findingQueryKey(findingId),
    queryFn: ({ signal }) => apiGet<Finding>(`/findings/${findingId}`, { signal }),
    staleTime: SETTLED_QUERY_STALE_MS,
  });
}

export function prefetchFindingReviewPanel() {
  return import('@/components/findings/finding-review-panel');
}

export function prefetchScanWorkspace(queryClient: QueryClient, scanId: string, status?: string) {
  const staleTime = status && isActiveScan(status) ? 0 : SETTLED_QUERY_STALE_MS;
  void queryClient.prefetchQuery({
    queryKey: scanStatusQueryKey(scanId),
    queryFn: ({ signal }) => apiGet<ScanSummary>(`/scans/${scanId}?view=status`, { signal }),
    staleTime,
  });
  void queryClient.prefetchQuery({
    queryKey: scanFindingsQueryKey(scanId, { page: 1, limit: 10 }),
    queryFn: ({ signal }) =>
      apiGet(`/findings?scanId=${scanId}&view=summary&page=1&limit=10`, { signal }),
    staleTime,
  });
}
