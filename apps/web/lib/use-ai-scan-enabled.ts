'use client';

import { useQuery } from '@tanstack/react-query';
import { ownerQuery } from '@/lib/queries';

export function useAiScanEnabled(): boolean {
  const query = useQuery(ownerQuery());
  return query.data?.aiScanEnabled === true;
}
