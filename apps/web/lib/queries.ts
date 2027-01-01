import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import {
  isFinding,
  isFindingFilterOptions,
  isFindingPage,
  isOwner,
  isPaginatedScans,
  isRecycleBinCount,
  isRecycleBinPage,
  isScanSummary,
} from '@/lib/api-guards';
import { findingsListPath } from '@/lib/finding-list-query';
import { LIST_PAGE_SIZE } from '@/lib/list-page-size';
import {
  findingQueryKey,
  ownerQueryKey,
  recycleBinCountQueryKey,
  recycleBinListQueryKey,
  scanFindingFilterOptionsQueryKey,
  scanFindingsQueryKey,
  scansListQueryKey,
  scanStatusQueryKey,
  SETTLED_QUERY_STALE_MS,
} from '@/lib/query-keys';

// Every read from the API. The server pages and the browser use the same keys and requests.

export function scansListQuery(page: number) {
  return queryOptions({
    queryKey: scansListQueryKey(page),
    queryFn: ({ signal }) =>
      apiGet(`/scans?page=${page}&limit=${LIST_PAGE_SIZE}`, isPaginatedScans, { signal }),
    staleTime: SETTLED_QUERY_STALE_MS,
  });
}

export function scanStatusQuery(scanId: string) {
  return queryOptions({
    queryKey: scanStatusQueryKey(scanId),
    queryFn: ({ signal }) => apiGet(`/scans/${scanId}?view=status`, isScanSummary, { signal }),
    staleTime: SETTLED_QUERY_STALE_MS,
  });
}

export function scanFindingsQuery({
  scanId,
  search = '',
  severity,
  page = 1,
}: {
  scanId: string;
  search?: string;
  severity?: string;
  page?: number;
}) {
  return queryOptions({
    queryKey: scanFindingsQueryKey(scanId, {
      q: search.trim() || undefined,
      severity,
      page,
      limit: LIST_PAGE_SIZE,
    }),
    queryFn: async ({ signal }) => {
      const result = await apiGet(
        findingsListPath({ scanId, q: search, severity, page }),
        isFindingPage,
        { signal },
      );
      if (signal.aborted) {
        throw new DOMException('The request was aborted.', 'AbortError');
      }
      return result;
    },
    staleTime: SETTLED_QUERY_STALE_MS,
  });
}

export function findingFilterOptionsQuery(scanId: string) {
  return queryOptions({
    queryKey: scanFindingFilterOptionsQueryKey(scanId),
    queryFn: ({ signal }) =>
      apiGet(
        `/findings/filter-options?scanId=${encodeURIComponent(scanId)}`,
        isFindingFilterOptions,
        { signal },
      ),
    staleTime: SETTLED_QUERY_STALE_MS,
  });
}

export function findingQuery(findingId: string) {
  return queryOptions({
    queryKey: findingQueryKey(findingId),
    queryFn: ({ signal }) => apiGet(`/findings/${findingId}`, isFinding, { signal }),
    staleTime: SETTLED_QUERY_STALE_MS,
  });
}

export function recycleBinListQuery(page: number) {
  return queryOptions({
    queryKey: recycleBinListQueryKey(page),
    queryFn: async ({ client, signal }) => {
      const result = await apiGet(
        `/scans/recycle-bin?page=${page}&limit=${LIST_PAGE_SIZE}`,
        isRecycleBinPage,
        { signal },
      );
      // Keeps the header badge equal to the total shown in the list.
      client.setQueryData(recycleBinCountQuery().queryKey, {
        total: result.total,
        version: result.version,
      });
      return result;
    },
    placeholderData: keepPreviousData,
    // The list also reloads whenever the shared version changes.
    staleTime: 30_000,
  });
}

export function recycleBinCountQuery() {
  return queryOptions({
    queryKey: recycleBinCountQueryKey,
    queryFn: ({ signal }) => apiGet('/scans/recycle-bin/count', isRecycleBinCount, { signal }),
    staleTime: 5_000,
    refetchOnWindowFocus: true,
  });
}

export function ownerQuery() {
  return queryOptions({
    queryKey: ownerQueryKey,
    queryFn: ({ signal }) => apiGet('/owner', isOwner, { signal }),
    staleTime: Infinity,
    retry: 3,
  });
}
