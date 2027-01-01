import { Suspense } from 'react';
import { ScanDetailSkeleton } from '@/components/loading/scan-detail-skeleton';
import { PrefetchedQueries } from '@/components/providers/prefetched-queries';
import { ScanDetailView } from '@/components/scans/scan-detail-view';
import { prefetchScanPage } from '@/lib/server-prefetch';

export default function ScanDetailPage({ params, searchParams }: PageProps<'/scans/[id]'>) {
  return (
    <Suspense fallback={<ScanDetailSkeleton />}>
      <PrefetchedQueries state={prefetchScanPage(params, searchParams)}>
        <ScanDetailView />
      </PrefetchedQueries>
    </Suspense>
  );
}
