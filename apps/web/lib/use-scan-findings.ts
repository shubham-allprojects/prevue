import { useEffect, useRef } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { findingFilterOptionsQuery, scanFindingsQuery } from '@/lib/queries';
import { scanFindingFilterOptionsQueryKey, SETTLED_QUERY_STALE_MS } from '@/lib/query-keys';

export function useScanFindings({
  scanId,
  scanActive,
  problemCount,
  search,
  severity,
  page,
}: {
  scanId: string;
  scanActive: boolean;
  problemCount: number;
  search: string;
  severity: string | undefined;
  page: number;
}) {
  const queryClient = useQueryClient();
  const findingsOptions = scanFindingsQuery({ scanId, search, severity, page });
  const findingsQuery = useQuery({
    ...findingsOptions,
    placeholderData: keepPreviousData,
    staleTime: scanActive ? 0 : SETTLED_QUERY_STALE_MS,
    refetchOnMount: scanActive ? 'always' : true,
    refetchInterval: scanActive ? 2000 : false,
  });

  const filterOptionsQuery = useQuery({
    ...findingFilterOptionsQuery(scanId),
    staleTime: scanActive ? 0 : SETTLED_QUERY_STALE_MS,
    refetchOnMount: scanActive ? 'always' : true,
  });

  const previousProblemCount = useRef(problemCount);
  useEffect(() => {
    if (!scanActive) {
      previousProblemCount.current = problemCount;
      return;
    }
    if (previousProblemCount.current === problemCount) {
      return;
    }
    previousProblemCount.current = problemCount;
    void queryClient.invalidateQueries({ queryKey: scanFindingFilterOptionsQueryKey(scanId) });
  }, [problemCount, queryClient, scanActive, scanId]);

  const activeKey = JSON.stringify(findingsOptions.queryKey);
  useEffect(() => {
    void queryClient.cancelQueries({
      predicate: (query) => {
        const key = query.queryKey;
        if (key[0] !== 'findings' || key[1] === 'filter-options') {
          return false;
        }
        const filters = key[1];
        if (
          !filters ||
          typeof filters !== 'object' ||
          !('scanId' in filters) ||
          !('page' in filters)
        ) {
          return false;
        }
        return filters.scanId === scanId && JSON.stringify(key) !== activeKey;
      },
    });
  }, [activeKey, queryClient, scanId]);

  return { findingsQuery, filterOptionsQuery };
}
