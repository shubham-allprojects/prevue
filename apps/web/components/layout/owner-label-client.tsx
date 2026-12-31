'use client';

import { useQuery } from '@tanstack/react-query';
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

  return <span aria-busy="true" className="inline-block min-w-[8.5rem]" />;
}
