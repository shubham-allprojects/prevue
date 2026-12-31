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
    queryFn: () => apiGet<OwnerResponse>('/owner'),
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
