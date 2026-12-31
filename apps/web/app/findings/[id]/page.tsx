import { redirect } from 'next/navigation';
import { apiGet } from '@/lib/api';
import type { Finding } from '@/lib/api-types';

export default async function FindingDetailPage({
  params,
}: PageProps<'/findings/[id]'>) {
  const { id } = await params;
  let scanId: string | null = null;
  try {
    const finding = await apiGet<Finding>(`/findings/${id}`);
    scanId = finding.scanId;
  } catch {
    scanId = null;
  }

  if (!scanId) {
    redirect('/');
  }

  redirect(`/scans/${scanId}?finding=${encodeURIComponent(id)}`);
}
