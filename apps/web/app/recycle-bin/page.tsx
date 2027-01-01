import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MainContent } from '@/components/layout/main-content';
import { PageBackLink, PageNav, type PageNavItem } from '@/components/layout/page-nav';
import { RecycleBinListSkeleton } from '@/components/loading/recycle-bin-skeleton';
import { PrefetchedQueries } from '@/components/providers/prefetched-queries';
import { RecycleBinView } from '@/components/scans/recycle-bin-view';
import { PAGE_TITLES } from '@/lib/page-titles';
import { prefetchRecycleBinPage } from '@/lib/server-prefetch';

export const metadata: Metadata = { title: PAGE_TITLES.recycleBin };

const navItems: PageNavItem[] = [{ label: 'Scans', href: '/' }, { label: 'Recycle Bin' }];

export default function RecycleBinPage({ searchParams }: PageProps<'/recycle-bin'>) {
  return (
    <MainContent className="max-w-3xl gap-6 py-8">
      <Suspense fallback={<PageBackLink href="/" label="Back to Scans" />}>
        <PageNav items={navItems} />
      </Suspense>
      <section className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Recycle Bin</h1>
        <p className="text-sm text-muted-foreground">
          Scans moved out of history stay here for 7 days. Restore a scan before it expires to keep
          its findings, reports, and evidence.
        </p>
      </section>
      <Suspense fallback={<RecycleBinListSkeleton />}>
        <PrefetchedQueries state={prefetchRecycleBinPage(searchParams)}>
          <RecycleBinView />
        </PrefetchedQueries>
      </Suspense>
    </MainContent>
  );
}
