'use client';

import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import { ScanDetailSkeleton } from '@/components/loading/scan-detail-skeleton';
import { ScanDetailView } from '@/components/resources/scan-detail-view';

export default function ScanDetailPage() {
  const params = useParams<{ id: string }>();
  const scanId = typeof params.id === 'string' ? params.id : '';
  return (
    <Suspense fallback={<ScanDetailSkeleton scanId={scanId} />}>
      <ScanDetailView scanId={scanId} />
    </Suspense>
  );
}
