import { Suspense } from 'react';
import { MainContent } from '@/components/layout/main-content';
import { FindingDetailView } from '@/components/resources/finding-detail-view';
import { LoadingIndicator } from '@/components/ui/loading-indicator';

async function FindingDetailLoader({
  params,
}: {
  params: PageProps<'/findings/[id]'>['params'];
}) {
  const { id } = await params;
  return <FindingDetailView findingId={id} />;
}

export default function FindingDetailPage({ params }: PageProps<'/findings/[id]'>) {
  return (
    <Suspense
      fallback={
        <MainContent>
          <LoadingIndicator label="Loading finding" />
        </MainContent>
      }
    >
      <FindingDetailLoader params={params} />
    </Suspense>
  );
}
