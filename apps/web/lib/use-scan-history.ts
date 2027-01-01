import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { LIST_PAGE_SIZE } from '@/lib/list-page-size';
import { rememberScansListHref, scansListHref } from '@/lib/navigation-context';
import { scansListQuery } from '@/lib/queries';
import { recycleBinCountQueryKey } from '@/lib/query-keys';

export function useScanHistory(page: number) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const scansQuery = useQuery({
    ...scansListQuery(page),
    placeholderData: keepPreviousData,
    refetchOnMount: (query) => (query.state.data?.hasActiveScan ? 'always' : true),
    refetchInterval: (current) => (current.state.data?.hasActiveScan ? 2000 : false),
  });
  const scans = scansQuery.data?.items ?? [];
  const totalScans = scansQuery.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(totalScans / LIST_PAGE_SIZE));
  const hasActiveScan = scansQuery.data?.hasActiveScan ?? false;
  const hadActiveScan = useRef(hasActiveScan);

  // A scan that finishes can push the oldest one into the Recycle Bin.
  useEffect(() => {
    if (hadActiveScan.current && !hasActiveScan) {
      void queryClient.invalidateQueries({ queryKey: recycleBinCountQueryKey });
    }
    hadActiveScan.current = hasActiveScan;
  }, [hasActiveScan, queryClient]);

  useEffect(() => {
    rememberScansListHref(scansListHref(page));
  }, [page]);

  useEffect(() => {
    void queryClient.cancelQueries({
      predicate: (query) => {
        const key = query.queryKey;
        if (key[0] !== 'scans' || key[1] === 'recycle-bin') {
          return false;
        }
        const filters = key[1];
        return Boolean(
          filters &&
          typeof filters === 'object' &&
          'page' in filters &&
          (filters as { page?: number }).page !== page,
        );
      },
    });
  }, [page, queryClient]);

  useEffect(() => {
    if (scansQuery.isSuccess && page > pageCount) {
      router.replace(scansListHref(pageCount));
    }
  }, [page, pageCount, router, scansQuery.isSuccess]);

  return { scansQuery, scans, totalScans, pageCount };
}
