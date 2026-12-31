'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Trash2Icon } from 'lucide-react';
import { apiGet } from '@/lib/api';
import type { PaginatedResult, RecycledScanSummary } from '@/lib/api-types';
import { recycleBinListQueryKey } from '@/lib/query-keys';

export function RecycleBinNavLink() {
  const recycleBinQuery = useQuery({
    queryKey: recycleBinListQueryKey(1),
    queryFn: ({ signal }) =>
      apiGet<PaginatedResult<RecycledScanSummary>>('/scans/recycle-bin?page=1&limit=10', { signal }),
    refetchInterval: 5000,
    select: (data) => data.total,
  });
  const count = recycleBinQuery.data ?? 0;

  return (
    <Link
      href="/recycle-bin"
      prefetch
      title="Recycle Bin"
      aria-label={count > 0 ? `Recycle Bin, ${count} recycled scans` : 'Recycle Bin'}
      className="relative inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Trash2Icon className="size-4" />
      {count > 0 ? (
        <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[0.65rem] font-medium text-primary-foreground">
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </Link>
  );
}
