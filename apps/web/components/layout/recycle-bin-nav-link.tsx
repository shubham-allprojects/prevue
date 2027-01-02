'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Trash2Icon } from 'lucide-react';
import { recycleBinCountQuery } from '@/lib/queries';
import { useIsClient } from '@/lib/use-is-client';

const RECYCLE_BIN_PAGE_POLL_MS = 5_000;
// Changes made in Prevue refresh the count directly. This only picks up expired scans and other tabs.
const OTHER_PAGES_POLL_MS = 60_000;

export function RecycleBinNavLink() {
  // The only Recycle Bin poll. The header is on every page, and the Recycle Bin page follows this result.
  const pathname = usePathname();
  const isClient = useIsClient();
  const recycleBinQuery = useQuery({
    ...recycleBinCountQuery(),
    refetchInterval: pathname === '/recycle-bin' ? RECYCLE_BIN_PAGE_POLL_MS : OTHER_PAGES_POLL_MS,
    select: (data) => data.total,
  });
  const count = isClient ? recycleBinQuery.data : undefined;
  const countUnavailable = isClient && recycleBinQuery.isError && count === undefined;
  const label = countUnavailable
    ? 'Recycle Bin, count unavailable'
    : count !== undefined && count > 0
      ? `Recycle Bin, ${count} recycled scans`
      : 'Recycle Bin';

  return (
    <Link
      href="/recycle-bin"
      tabIndex={0}
      prefetch
      title={countUnavailable ? 'Recycle Bin count unavailable' : 'Recycle Bin'}
      aria-label={label}
      className="relative inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Trash2Icon className="size-4" />
      {countUnavailable ? (
        <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-2xs font-medium text-white">
          !
        </span>
      ) : count !== undefined && count > 0 ? (
        <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-2xs font-medium text-primary-foreground">
          {count}
        </span>
      ) : null}
    </Link>
  );
}
