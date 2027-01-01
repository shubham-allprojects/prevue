import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@/components/ui/toast-manager';
import { apiSend } from '@/lib/api';
import { isScanSummary } from '@/lib/api-guards';
import { LIST_PAGE_SIZE } from '@/lib/list-page-size';
import { recycleBinHref } from '@/lib/navigation-context';
import { recycleBinCountQuery, recycleBinListQuery } from '@/lib/queries';
import { invalidateScanWorkspace } from '@/lib/query-keys';
import { useIsClient } from '@/lib/use-is-client';

export function useRecycleBin(page: number) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const isClient = useIsClient();
  const recycleBinQuery = useQuery({
    ...recycleBinListQuery(page),
    refetchOnWindowFocus: true,
    // The list reloads when the shared version changes, so it only retries here after a failure.
    refetchInterval: (query) =>
      query.state.status === 'error' && query.state.fetchFailureCount < 4 ? 5000 : false,
  });
  const recycleBinCount = useQuery({
    ...recycleBinCountQuery(),
    // The header badge polls this count. Rendering on each check keeps expired scans marked as expired.
    notifyOnChangeProps: 'all',
  });
  // The badge can load before this list is hydrated. Waiting keeps the first render equal to the server HTML.
  const latestCount = isClient ? recycleBinCount.data : undefined;
  const restoreMutation = useMutation({
    mutationFn: (scanId: string) => apiSend(`/scans/${scanId}/restore`, 'POST', isScanSummary),
    onSuccess: async (scan) => {
      await queryClient.cancelQueries({ queryKey: ['scans', 'recycle-bin'] });
      // Rows move up a page after a restore, so pages that are not on screen are out of date.
      queryClient.removeQueries({ queryKey: ['scans', 'recycle-bin'], type: 'inactive' });
      toast.add({
        title: 'Scan restored',
        description: 'The scan is back in Previous scans.',
        type: 'success',
      });
      await invalidateScanWorkspace(queryClient, scan.id);
    },
  });

  const recycledScans = recycleBinQuery.data?.items ?? [];
  // Pagination and the badge both follow the database count, not a cached page total.
  const recycledTotal = latestCount?.total ?? recycleBinQuery.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(recycledTotal / LIST_PAGE_SIZE));
  // While the next page loads, the rows on screen still belong to the previous one.
  const rowsStart = ((recycleBinQuery.data?.page ?? page) - 1) * LIST_PAGE_SIZE;
  const pageSettled = recycleBinQuery.isSuccess && !recycleBinQuery.isPlaceholderData;
  const refetchRecycleBin = recycleBinQuery.refetch;

  useEffect(() => {
    if (pageSettled && page > pageCount) {
      router.replace(recycleBinHref(pageCount));
    }
  }, [page, pageCount, pageSettled, router]);

  useEffect(() => {
    const listVersion = recycleBinQuery.data?.version;
    const latestVersion = latestCount?.version;
    if (
      listVersion === undefined ||
      latestVersion === undefined ||
      listVersion === latestVersion ||
      recycleBinQuery.isError ||
      recycleBinQuery.isFetching ||
      recycleBinQuery.isPlaceholderData
    ) {
      return;
    }
    void refetchRecycleBin();
  }, [
    latestCount?.version,
    recycleBinQuery.data?.version,
    recycleBinQuery.isError,
    recycleBinQuery.isFetching,
    recycleBinQuery.isPlaceholderData,
    refetchRecycleBin,
  ]);

  return { recycleBinQuery, restoreMutation, recycledScans, recycledTotal, pageCount, rowsStart };
}
