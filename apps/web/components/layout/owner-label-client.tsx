'use client';

import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/skeleton';
import { apiGet } from '@/lib/api';

type OwnerResponse = {
  name: string;
  label: string;
};

export function OwnerLabelClient() {
  const query = useQuery({
    queryKey: ['owner'],
    queryFn: ({ signal }) => apiGet<OwnerResponse>('/owner', { signal }),
    staleTime: Infinity,
    retry: 3,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  if (query.data?.label) {
    return <span>{query.data.label}</span>;
  }

  if (query.isError) {
    return <span className="inline-block min-w-[8.5rem]" />;
  }

  return (
    <span aria-busy="true" className="inline-flex min-w-[8.5rem] items-center">
      <span className="sr-only">Loading owner</span>
      <Skeleton className="h-4 w-[8.5rem]" aria-hidden="true" />
    </span>
  );
}
