import { Suspense } from 'react';
import { MainContent } from '@/components/layout/main-content';
import { ScanDetailView } from '@/components/resources/scan-detail-view';
import { LoadingIndicator } from '@/components/ui/loading-indicator';

async function ScanDetailLoader({
  params,
}: {
  params: PageProps<'/scans/[id]'>['params'];
}) {
  const { id } = await params;
  return <ScanDetailView scanId={id} />;
}

export default function ScanDetailPage({ params }: PageProps<'/scans/[id]'>) {
  return (
    <Suspense
      fallback={
        <MainContent>
          <LoadingIndicator label="Loading scan" />
        </MainContent>
      }
    >
      <ScanDetailLoader params={params} />
    </Suspense>
  );
}
