'use client';

import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';

type OwnerResponse = {
  name: string;
  label: string;
};

export function OwnerLabel() {
  const query = useQuery({
    queryKey: ['owner'],
    queryFn: () => apiGet<OwnerResponse>('/owner'),
    staleTime: Infinity,
  });

  return <span>{query.data?.label ?? 'Owner'}</span>;
}
