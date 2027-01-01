import { notFound, redirect } from 'next/navigation';
import { FindingLoadError } from '@/components/findings/finding-load-error';
import { ApiError, apiGet, errorMessage } from '@/lib/api';
import { isFinding } from '@/lib/api-guards';
import { findingScanDetailsHref } from '@/lib/finding-query';

// The answer is a redirect or a 404, so nothing can be shown before the API replies.
export const instant = false;

// A finding opens on top of its scan, so this address sends the visitor there.
export default async function FindingDetailPage({
  params,
  searchParams,
}: PageProps<'/findings/[id]'>) {
  const [{ id }, query] = await Promise.all([params, searchParams]);

  let scanId: string;
  try {
    scanId = (await apiGet(`/findings/${id}`, isFinding)).scanId;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      notFound();
    }
    return <FindingLoadError message={errorMessage(error)} />;
  }

  redirect(findingScanDetailsHref(scanId, id, query));
}
