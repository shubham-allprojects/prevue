'use client';

import { use, type ReactNode } from 'react';
import { HydrationBoundary, type DehydratedState } from '@tanstack/react-query';
import { useIsClient } from '@/lib/use-is-client';

/**
 * Adds data loaded on the server to the query cache for the first render of a page load.
 * It never waits during navigation inside Prevue, so cached data still appears immediately.
 */
export function PrefetchedQueries({
  state,
  children,
}: {
  state: Promise<DehydratedState | undefined>;
  children: ReactNode;
}) {
  const isClient = useIsClient();
  return (
    <HydrationBoundary state={isClient ? undefined : use(state)}>{children}</HydrationBoundary>
  );
}
