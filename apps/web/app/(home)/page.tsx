import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MainContent } from '@/components/layout/main-content';
import { ScanHistoryListSkeleton } from '@/components/loading/scan-home-skeleton';
import { PrefetchedQueries } from '@/components/providers/prefetched-queries';
import { ScanPreviousScans } from '@/components/scans/scan-previous-scans';
import { ScanStartPanel } from '@/components/scans/scan-start-panel';
import { PAGE_TITLES } from '@/lib/page-titles';
import { prefetchScansPage } from '@/lib/server-prefetch';

export const metadata: Metadata = { title: PAGE_TITLES.home };

export default function Home({ searchParams }: PageProps<'/'>) {
  return (
    <MainContent className="max-w-3xl gap-8 py-8">
      <section className="space-y-3 text-center sm:text-left">
        <h1 className="text-2xl font-semibold tracking-tight">Scan an application</h1>
        <p className="text-sm text-muted-foreground">
          Enter a website URL. Prevue will scan it and show any problems it finds.
        </p>
      </section>

      <ScanStartPanel />

      <Suspense
        fallback={
          <section className="space-y-3">
            <h2 className="text-sm font-medium">Previous scans</h2>
            <ScanHistoryListSkeleton />
          </section>
        }
      >
        <PrefetchedQueries state={prefetchScansPage(searchParams)}>
          <ScanPreviousScans />
        </PrefetchedQueries>
      </Suspense>
    </MainContent>
  );
}
