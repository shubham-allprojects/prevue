import { Suspense } from 'react';
import { MainContent } from '@/components/layout/main-content';
import { ScanDetailView } from '@/components/resources/scan-detail-view';
import { LoadingIndicator } from '@/components/ui/loading-indicator';

async function ScanDetailLoader({
  params,
  searchParams,
}: {
  params: PageProps<'/scans/[id]'>['params'];
  searchParams: PageProps<'/scans/[id]'>['searchParams'];
}) {
  const { id } = await params;
  const query = await searchParams;
  const findingId = typeof query.finding === 'string' ? query.finding : undefined;
  return <ScanDetailView scanId={id} initialFindingId={findingId} />;
}

export default function ScanDetailPage({
  params,
  searchParams,
}: PageProps<'/scans/[id]'>) {
  return (
    <Suspense
      fallback={
        <MainContent>
          <LoadingIndicator label="Loading scan" />
        </MainContent>
      }
    >
      <ScanDetailLoader params={params} searchParams={searchParams} />
    </Suspense>
  );
}
