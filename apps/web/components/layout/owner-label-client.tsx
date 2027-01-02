'use client';

import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/skeleton';
import { ownerQuery } from '@/lib/queries';
import { useIsClient } from '@/lib/use-is-client';

export function OwnerLabelClient() {
  const isClient = useIsClient();
  const query = useQuery({
    ...ownerQuery(),
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  if (isClient && query.data?.label) {
    return (
      <span className="inline-block max-w-full whitespace-nowrap" title={query.data.label}>
        {query.data.label}
      </span>
    );
  }

  if (isClient && query.isError) {
    return (
      <span className="inline-flex min-w-34 items-center gap-2">
        <span>Owner unavailable</span>
        <button
          type="button"
          className="text-xs underline underline-offset-2"
          onClick={() => void query.refetch()}
        >
          Retry
        </button>
      </span>
    );
  }

  return (
    <span aria-busy="true" className="inline-flex min-w-34 items-center">
      <span className="sr-only">Loading owner</span>
      <Skeleton className="h-4 w-34" aria-hidden="true" />
    </span>
  );
}
