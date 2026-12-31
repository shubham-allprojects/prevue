import type { QueryClient } from '@tanstack/react-query';
import type { Finding, PaginatedResult, PaginatedScans, RecycledScanSummary } from '@/lib/api-types';
import { layoutFromTotal, type ListSkeletonLayout } from '@/lib/list-skeleton-layout';
import {
  findingQueryKey,
  recycleBinListQueryKey,
  scanFindingsQueryKey,
  scansListQueryKey,
} from '@/lib/query-keys';
import { readCachedScanSummary } from '@/lib/scan-cache';

function paginatedTotal(value: unknown): number | undefined {
  if (
    value &&
    typeof value === 'object' &&
    'total' in value &&
    typeof (value as { total: unknown }).total === 'number'
  ) {
    return (value as { total: number }).total;
  }
  return undefined;
}

function isPaginatedScans(value: unknown): value is PaginatedScans {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'hasActiveScan' in value &&
      Array.isArray((value as PaginatedScans).items),
  );
}

export function readCachedScansListLayout(queryClient: QueryClient, page: number): ListSkeletonLayout {
  const exact = paginatedTotal(queryClient.getQueryData(scansListQueryKey(page)));
  if (exact !== undefined) {
    return layoutFromTotal(exact, page);
  }

  const lists = queryClient.getQueriesData<PaginatedScans>({ queryKey: ['scans'] });
  for (const [key, data] of lists) {
    if (key[1] === 'recycle-bin' || !isPaginatedScans(data)) {
      continue;
    }
    return layoutFromTotal(data.total, page);
  }

  return {};
}

export function readCachedRecycleBinLayout(queryClient: QueryClient, page: number): ListSkeletonLayout {
  const exact = paginatedTotal(queryClient.getQueryData(recycleBinListQueryKey(page)));
  if (exact !== undefined) {
    return layoutFromTotal(exact, page);
  }

  const firstPage = queryClient.getQueryData<PaginatedResult<RecycledScanSummary>>(
    recycleBinListQueryKey(1),
  );
  return layoutFromTotal(firstPage?.total, page);
}

export function readCachedFindingsLayout(
  queryClient: QueryClient,
  options: {
    scanId: string;
    page: number;
    q?: string;
    severity?: string;
    problemCount?: number;
    filtersActive?: boolean;
  },
): ListSkeletonLayout {
  const cached = queryClient.getQueryData<PaginatedResult<unknown>>(
    scanFindingsQueryKey(options.scanId, {
      q: options.q,
      severity: options.severity,
      page: options.page,
      limit: 10,
    }),
  );
  const cachedTotal = paginatedTotal(cached);
  if (cachedTotal !== undefined) {
    return layoutFromTotal(cachedTotal, options.page);
  }

  if (!options.filtersActive && options.problemCount !== undefined) {
    return layoutFromTotal(options.problemCount, options.page);
  }

  const lists = queryClient.getQueriesData<PaginatedResult<unknown>>({ queryKey: ['findings'] });
  for (const [key, data] of lists) {
    const filters = key[1];
    if (
      !filters ||
      typeof filters !== 'object' ||
      !('scanId' in filters) ||
      (filters as { scanId?: string }).scanId !== options.scanId
    ) {
      continue;
    }
    const total = paginatedTotal(data);
    if (total === undefined) {
      continue;
    }
    const cachedFilters = filters as { q?: string; severity?: string };
    if ((cachedFilters.q ?? '') === (options.q ?? '') && (cachedFilters.severity ?? '') === (options.severity ?? '')) {
      return layoutFromTotal(total, options.page);
    }
  }

  return {};
}

export function readCachedScanProblemCount(queryClient: QueryClient, scanId: string): number | undefined {
  return readCachedScanSummary(queryClient, scanId)?.problemCount;
}

export type KnownFindingLayout = {
  evidenceCount?: number;
  hasSuggestedFix?: boolean;
};

export function readKnownFindingLayout(
  queryClient: QueryClient,
  findingId: string | null | undefined,
): KnownFindingLayout {
  if (!findingId) {
    return {};
  }

  const finding = queryClient.getQueryData<Finding>(findingQueryKey(findingId));
  if (!finding) {
    return {};
  }

  return {
    evidenceCount: Array.isArray(finding.evidence) ? finding.evidence.length : undefined,
    hasSuggestedFix: 'suggestedFix' in finding ? Boolean(finding.suggestedFix) : undefined,
  };
}
