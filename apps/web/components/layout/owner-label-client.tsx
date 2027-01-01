'use client';

import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/skeleton';
import { ownerQuery } from '@/lib/queries';

export function OwnerLabelClient() {
  const query = useQuery({
    ...ownerQuery(),
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  if (query.data?.label) {
    return <span>{query.data.label}</span>;
  }

  if (query.isError) {
    return <span className="inline-block min-w-34" />;
  }

  return (
    <span aria-busy="true" className="inline-flex min-w-34 items-center">
      <span className="sr-only">Loading owner</span>
      <Skeleton className="h-4 w-34" aria-hidden="true" />
    </span>
  );
}
