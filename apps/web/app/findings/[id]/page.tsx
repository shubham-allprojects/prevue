import { notFound, redirect } from 'next/navigation';
import { ApiError, apiGet } from '@/lib/api';
import type { Finding } from '@/lib/api-types';

export default async function FindingDetailPage({
  params,
}: PageProps<'/findings/[id]'>) {
  const { id } = await params;
  let scanId: string | null = null;

  try {
    const finding = await apiGet<Finding>(`/findings/${id}`);
    scanId = finding.scanId;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      notFound();
    }
    console.error('Failed to load finding', error);
    throw error;
  }

  if (!scanId) {
    notFound();
  }

  redirect(`/scans/${scanId}?finding=${encodeURIComponent(id)}`);
}
