import { LIST_PAGE_SIZE } from '@/lib/list-page-size';

export const SETTLED_QUERY_STALE_MS = 5 * 60_000;

export const ownerQueryKey = ['owner'] as const;

export function scansListQueryKey(page: number) {
  return ['scans', { page }] as const;
}

export function recycleBinListQueryKey(page: number, limit = LIST_PAGE_SIZE) {
  return ['scans', 'recycle-bin', { page, limit }] as const;
}

export const recycleBinCountQueryKey = ['scans', 'recycle-bin', 'count'] as const;

export function scanStatusQueryKey(scanId: string) {
  return ['scan', scanId] as const;
}

export type ScanFindingsListFilters = {
  scanId: string;
  q?: string;
  severity?: string;
  status?: string;
  page: number;
  limit?: number;
};

export function scanFindingsQueryKey(
  scanId: string,
  filters?: Omit<ScanFindingsListFilters, 'scanId'>,
) {
  return filters
    ? (['findings', { scanId, ...filters }] as const)
    : (['findings', { scanId }] as const);
}

export function scanFindingFilterOptionsQueryKey(scanId: string) {
  return ['findings', 'filter-options', { scanId }] as const;
}

export function findingQueryKey(findingId: string) {
  return ['finding', findingId] as const;
}

export function scanFindingsInvalidatePredicate(scanId: string) {
  return (query: { queryKey: readonly unknown[] }) => {
    const key = query.queryKey;
    if (key[0] !== 'findings') {
      return false;
    }
    const scope = key[1] === 'filter-options' ? key[2] : key[1];
    return Boolean(
      scope &&
      typeof scope === 'object' &&
      'scanId' in scope &&
      (scope as { scanId?: string }).scanId === scanId,
    );
  };
}

export async function invalidateScanWorkspace(
  queryClient: {
    invalidateQueries: (filters: {
      queryKey?: readonly unknown[];
      predicate?: (query: { queryKey: readonly unknown[] }) => boolean;
    }) => Promise<unknown>;
  },
  scanId?: string,
) {
  await Promise.all([
    // Recycle Bin keys also start with 'scans'.
    queryClient.invalidateQueries({ queryKey: ['scans'] }),
    queryClient.invalidateQueries({ queryKey: ['applications'] }),
    scanId
      ? queryClient.invalidateQueries({ predicate: scanFindingsInvalidatePredicate(scanId) })
      : queryClient.invalidateQueries({ queryKey: ['findings'] }),
    queryClient.invalidateQueries({ queryKey: ['finding'] }),
    scanId ? queryClient.invalidateQueries({ queryKey: ['scan', scanId] }) : Promise.resolve(),
  ]);
}
