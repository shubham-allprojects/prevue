export function scansListQueryKey(page: number) {
  return ['scans', { page }] as const;
}

export function recycleBinListQueryKey(page: number, limit = 10) {
  return ['scans', 'recycle-bin', { page, limit }] as const;
}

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

export function scanFindingsQueryKey(scanId: string, filters?: Omit<ScanFindingsListFilters, 'scanId'>) {
  return filters ? (['findings', { scanId, ...filters }] as const) : (['findings', { scanId }] as const);
}

export function scanFindingFilterOptionsQueryKey(scanId: string) {
  return ['findings', 'filter-options', { scanId }] as const;
}

export function findingQueryKey(findingId: string) {
  return ['finding', findingId] as const;
}

export async function invalidateScanWorkspace(
  queryClient: {
    invalidateQueries: (filters: { queryKey: readonly unknown[] }) => Promise<unknown>;
  },
  scanId?: string,
) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['scans'] }),
    queryClient.invalidateQueries({ queryKey: ['scans', 'recycle-bin'] }),
    queryClient.invalidateQueries({ queryKey: ['applications'] }),
    queryClient.invalidateQueries({ queryKey: ['findings'] }),
    queryClient.invalidateQueries({ queryKey: ['finding'] }),
    scanId ? queryClient.invalidateQueries({ queryKey: ['scan', scanId] }) : Promise.resolve(),
  ]);
}
