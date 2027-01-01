import type { QueryClient } from '@tanstack/react-query';
import { isPaginatedScans } from '@/lib/api-guards';
import type { ScanSummary } from '@/lib/api-types';
import { scanFindingsQuery, scanStatusQuery } from '@/lib/queries';
import { scanStatusQueryKey, SETTLED_QUERY_STALE_MS } from '@/lib/query-keys';
import { isActiveScan } from '@/lib/scan-status';

export function readCachedScanSummary(
  queryClient: QueryClient,
  scanId: string,
): ScanSummary | undefined {
  const cached = queryClient.getQueryData<ScanSummary>(scanStatusQueryKey(scanId));
  if (cached) {
    return cached;
  }

  const lists = queryClient.getQueriesData({ queryKey: ['scans'] });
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

export function prefetchScanWorkspace(queryClient: QueryClient, scanId: string, status?: string) {
  const staleTime = status && isActiveScan(status) ? 0 : SETTLED_QUERY_STALE_MS;
  void queryClient.prefetchQuery({ ...scanStatusQuery(scanId), staleTime });
  void queryClient.prefetchQuery({ ...scanFindingsQuery({ scanId }), staleTime });
}
