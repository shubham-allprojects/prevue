'use client';

import { useParams } from 'next/navigation';
import { ScanDetailView } from '@/components/resources/scan-detail-view';

export default function ScanDetailPage() {
  const params = useParams<{ id: string }>();
  const scanId = typeof params.id === 'string' ? params.id : '';
  return <ScanDetailView scanId={scanId} />;
}
